import { CalendarEvent } from './CalendarEvent';
import { HOLD_TAG } from './CalendarEventTags';
import { ExistingHoldPlaceholder } from './ExistingHoldPlaceholder';
import { HoldPlaceholder } from './HoldPlaceholder';

export { HOLD_TAG };

export class HoldPlaceholderReconciliation {
  static computePushDesiredPlaceholders(
    ownEvents: CalendarEvent[],
    hubEvents: CalendarEvent[],
    ownAccountEmail: string,
    meetingOkTitle: string,
  ): HoldPlaceholder[] {
    const hubDirectInviteTimeRangeKeys = new Set(
      hubEvents
        .filter((event) => !event.title.includes(HOLD_TAG))
        .filter((event) => !event.isDeclined)
        .map((event) => `${event.startAt.getTime()}_${event.endAt.getTime()}`),
    );
    const desired = ownEvents
      .filter((event) => !event.isAllDay)
      .filter((event) => !event.title.includes(HOLD_TAG))
      .filter((event) => event.title !== meetingOkTitle)
      .filter((event) => !event.isDeclined)
      .filter(
        (event) =>
          !hubDirectInviteTimeRangeKeys.has(
            `${event.startAt.getTime()}_${event.endAt.getTime()}`,
          ),
      )
      .map(
        (event) =>
          new HoldPlaceholder(
            `${HOLD_TAG} ${ownAccountEmail} ${event.title}`,
            event.startAt,
            event.endAt,
          ),
      );
    return HoldPlaceholderReconciliation.deduplicate(desired);
  }

  static computePullDesiredPlaceholders(
    hubEvents: CalendarEvent[],
    ownAccountEmail: string,
    meetingOkTag: string,
    meetingOkTitle: string,
  ): HoldPlaceholder[] {
    const ownHoldPrefixes =
      HoldPlaceholderReconciliation.ownHoldPrefixes(ownAccountEmail);
    const desired = hubEvents
      .filter((event) => !event.isAllDay)
      .filter(
        (event) =>
          event.title !==
            HoldPlaceholderReconciliation.ownHoldTitle(ownAccountEmail) &&
          !ownHoldPrefixes.some(
            (prefix) => prefix !== null && event.title.startsWith(prefix),
          ),
      )
      .filter((event) => !event.isDeclined)
      .map(
        (event) =>
          new HoldPlaceholder(
            event.title.includes(meetingOkTag) ? meetingOkTitle : HOLD_TAG,
            event.startAt,
            event.endAt,
          ),
      );
    return HoldPlaceholderReconciliation.deduplicate(desired);
  }

  static selectPushExistingPlaceholders(
    hubEvents: CalendarEvent[],
    ownAccountEmail: string,
  ): ExistingHoldPlaceholder[] {
    const [ownHoldPrefix, legacyOwnHoldPrefix] =
      HoldPlaceholderReconciliation.ownHoldPrefixes(ownAccountEmail);
    return hubEvents
      .filter(
        (event) =>
          event.title ===
            HoldPlaceholderReconciliation.ownHoldTitle(ownAccountEmail) ||
          event.title.startsWith(ownHoldPrefix) ||
          (legacyOwnHoldPrefix !== null &&
            event.title.startsWith(legacyOwnHoldPrefix)),
      )
      .map(
        (event) =>
          new ExistingHoldPlaceholder(
            event.id,
            event.title,
            event.startAt,
            event.endAt,
          ),
      );
  }

  static selectPullExistingPlaceholders(
    ownEvents: CalendarEvent[],
    meetingOkTitle?: string,
    ownAccountEmail?: string,
  ): ExistingHoldPlaceholder[] {
    const ownHoldPrefixes =
      ownAccountEmail === undefined
        ? []
        : HoldPlaceholderReconciliation.ownHoldPrefixes(ownAccountEmail);
    const ownHoldTitles =
      ownAccountEmail === undefined
        ? []
        : [HoldPlaceholderReconciliation.ownHoldTitle(ownAccountEmail)];
    return ownEvents
      .filter(
        (event) =>
          event.title === meetingOkTitle ||
          (event.title.startsWith(HOLD_TAG) &&
            !ownHoldTitles.includes(event.title) &&
            !ownHoldPrefixes.some((prefix) =>
              prefix === null ? false : event.title.startsWith(prefix),
            )),
      )
      .map(
        (event) =>
          new ExistingHoldPlaceholder(
            event.id,
            event.title,
            event.startAt,
            event.endAt,
          ),
      );
  }

  static reconcile(
    desired: HoldPlaceholder[],
    existing: ExistingHoldPlaceholder[],
  ): { toCreate: HoldPlaceholder[]; toDelete: ExistingHoldPlaceholder[] } {
    const existingKeys = new Set(
      existing.map((placeholder) => placeholder.dedupKey()),
    );
    const desiredKeys = new Set(
      desired.map((placeholder) => placeholder.dedupKey()),
    );
    const toCreate = HoldPlaceholderReconciliation.deduplicate(desired).filter(
      (placeholder) => !existingKeys.has(placeholder.dedupKey()),
    );
    const toDelete = existing.filter(
      (placeholder) => !desiredKeys.has(placeholder.dedupKey()),
    );
    return { toCreate, toDelete };
  }

  static separateDuplicateExistingPlaceholders(
    existing: ExistingHoldPlaceholder[],
  ): {
    kept: ExistingHoldPlaceholder[];
    duplicates: ExistingHoldPlaceholder[];
  } {
    const groups = new Map<string, ExistingHoldPlaceholder[]>();
    for (const placeholder of existing) {
      const key = placeholder.dedupKey();
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, [placeholder]);
      } else {
        group.push(placeholder);
      }
    }
    const kept: ExistingHoldPlaceholder[] = [];
    const duplicates: ExistingHoldPlaceholder[] = [];
    for (const group of groups.values()) {
      const sorted = [...group].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      );
      kept.push(sorted[0]);
      duplicates.push(...sorted.slice(1));
    }
    return { kept, duplicates };
  }

  private static deduplicate(
    placeholders: HoldPlaceholder[],
  ): HoldPlaceholder[] {
    const seen = new Set<string>();
    const unique: HoldPlaceholder[] = [];
    for (const placeholder of placeholders) {
      const key = placeholder.dedupKey();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(placeholder);
      }
    }
    return unique;
  }

  private static ownHoldPrefixes(
    ownAccountEmail: string,
  ): [string, string | null] {
    const ownHoldPrefix = `${HOLD_TAG} ${ownAccountEmail} `;
    const atIndex = ownAccountEmail.indexOf('@');
    const legacyOwnHoldPrefix =
      atIndex === -1
        ? null
        : `${HOLD_TAG} ${ownAccountEmail.slice(atIndex + 1)} `;
    return [ownHoldPrefix, legacyOwnHoldPrefix];
  }

  private static ownHoldTitle(ownAccountEmail: string): string {
    return `${HOLD_TAG} ${ownAccountEmail}`;
  }
}
