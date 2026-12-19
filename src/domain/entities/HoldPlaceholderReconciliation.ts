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
    const ownHoldPrefix =
      HoldPlaceholderReconciliation.ownHoldPrefix(ownAccountEmail);
    const legacyOwnHoldPrefix =
      HoldPlaceholderReconciliation.legacyOwnHoldPrefix(ownAccountEmail);
    const legacyOwnHoldTitle =
      HoldPlaceholderReconciliation.legacyOwnHoldTitle(ownAccountEmail);
    const desired = hubEvents
      .filter((event) => !event.isAllDay)
      .filter(
        (event) =>
          !event.title.startsWith(ownHoldPrefix) &&
          event.title !==
            HoldPlaceholderReconciliation.ownHoldTitle(ownAccountEmail) &&
          !(
            legacyOwnHoldPrefix !== null &&
            event.title.startsWith(legacyOwnHoldPrefix)
          ) &&
          event.title !== legacyOwnHoldTitle,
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
    ownEvents: CalendarEvent[],
    meetingOkTitle: string,
  ): ExistingHoldPlaceholder[] {
    const ownHoldPrefix =
      HoldPlaceholderReconciliation.ownHoldPrefix(ownAccountEmail);
    const legacyOwnHoldPrefix =
      HoldPlaceholderReconciliation.legacyOwnHoldPrefix(ownAccountEmail);
    const legacyOwnHoldTitle =
      HoldPlaceholderReconciliation.legacyOwnHoldTitle(ownAccountEmail);
    const eligibleOwnEvents = ownEvents
      .filter((event) => !event.isAllDay)
      .filter((event) => !event.title.includes(HOLD_TAG))
      .filter((event) => event.title !== meetingOkTitle)
      .filter((event) => !event.isDeclined);
    const matchingLegacyKeys = new Set(
      eligibleOwnEvents.map(
        (event) =>
          `${legacyOwnHoldTitle} ${event.title}_${event.startAt.getTime()}_${event.endAt.getTime()}`,
      ),
    );
    return hubEvents
      .filter(
        (event) =>
          event.title ===
            HoldPlaceholderReconciliation.ownHoldTitle(ownAccountEmail) ||
          event.title.startsWith(ownHoldPrefix) ||
          (legacyOwnHoldPrefix !== null &&
            matchingLegacyKeys.has(
              `${event.title}_${event.startAt.getTime()}_${event.endAt.getTime()}`,
            )) ||
          HoldPlaceholderReconciliation.isOwnTitledLegacyPlaceholder(
            event,
            ownAccountEmail,
            legacyOwnHoldPrefix,
          ),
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
    meetingOkTitle: string,
  ): ExistingHoldPlaceholder[] {
    return ownEvents
      .filter(
        (event) =>
          (event.title.startsWith(HOLD_TAG) &&
            event.title !== meetingOkTitle) ||
          (event.title === meetingOkTitle && event.isSyncCreatedPlaceholder),
      )
      .map(
        (event) =>
          new ExistingHoldPlaceholder(
            event.id,
            event.title,
            event.startAt,
            event.endAt,
            event.isSyncCreatedPlaceholder,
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

  private static ownHoldPrefix(ownAccountEmail: string): string {
    return `${HOLD_TAG} ${ownAccountEmail} `;
  }

  private static legacyOwnHoldPrefix(ownAccountEmail: string): string | null {
    const atIndex = ownAccountEmail.indexOf('@');
    return atIndex === -1
      ? null
      : `${HOLD_TAG} ${ownAccountEmail.slice(atIndex + 1)} `;
  }

  private static legacyOwnHoldTitle(ownAccountEmail: string): string | null {
    const legacyOwnHoldPrefix =
      HoldPlaceholderReconciliation.legacyOwnHoldPrefix(ownAccountEmail);
    return legacyOwnHoldPrefix === null
      ? null
      : legacyOwnHoldPrefix.slice(0, -1);
  }

  private static ownHoldTitle(ownAccountEmail: string): string {
    return `${HOLD_TAG} ${ownAccountEmail}`;
  }

  private static isOwnTitledLegacyPlaceholder(
    event: CalendarEvent,
    ownAccountEmail: string,
    legacyOwnHoldPrefix: string | null,
  ): boolean {
    return (
      legacyOwnHoldPrefix !== null &&
      event.title.startsWith(legacyOwnHoldPrefix) &&
      event.creatorEmails.includes(ownAccountEmail)
    );
  }
}
