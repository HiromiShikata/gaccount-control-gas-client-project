import { CalendarEvent } from '../entities/CalendarEvent';
import { CalendarEventColor } from '../entities/CalendarEventColor';
import { CalendarRef } from '../entities/CalendarRef';
import { HoldPlaceholder } from '../entities/HoldPlaceholder';
import { HOLD_TAG } from '../entities/HoldPlaceholderReconciliation';
import { CalendarPort } from './adapter-interfaces/CalendarPort';
import { HoldPlaceholderPort } from './adapter-interfaces/HoldPlaceholderPort';
import { ConfigPort } from './adapter-interfaces/ConfigPort';
import { LogPort } from './adapter-interfaces/LogPort';
import { CalendarHoldMirrorSyncUseCase } from './CalendarHoldMirrorSyncUseCase';

const OWN_ACCOUNT_EMAIL = 'owner@example.com';
const OWN_DOMAIN = 'example.com';
const OTHER_DOMAIN = 'other.example.org';
const HUB_CALENDAR_ID = 'hub-calendar-id';
const NOW = new Date('2020-01-01T00:00:00Z');
const SLOT_START = new Date('2020-01-01T09:00:00Z');
const SLOT_END = new Date('2020-01-01T09:30:00Z');
const SOURCE_TITLE = 'Standup';

const CONFIG: Record<string, string> = {
  HUB_CALENDAR_ID,
  SYNC_DAYS: '90',
  MEETING_OK_TAG: '#meeting-ok',
  MEETING_OK_TITLE: 'Available for meeting',
};

const placeholderTitle = (domain: string, sourceTitle: string): string =>
  `${HOLD_TAG} ${domain} ${sourceTitle}`;

const legacyPlaceholderTitle = (sourceTitle: string): string =>
  `${HOLD_TAG} ${OWN_DOMAIN} ${sourceTitle}`;

const titlelessLegacyPlaceholderTitle = (): string =>
  `${HOLD_TAG} ${OWN_DOMAIN}`;

const hubPlaceholder = (
  id: string,
  domain: string,
  sourceTitle: string = SOURCE_TITLE,
): CalendarEvent =>
  new CalendarEvent(
    id,
    placeholderTitle(domain, sourceTitle),
    SLOT_START,
    SLOT_END,
    false,
    false,
  );

const hubPlaceholderTitled = (
  id: string,
  title: string,
  creatorEmails: readonly string[] = [],
): CalendarEvent =>
  Object.assign(
    new CalendarEvent(id, title, SLOT_START, SLOT_END, false, false),
    { creatorEmails },
  );

const ownSourceEvent = (id: string, title: string = SOURCE_TITLE) =>
  new CalendarEvent(id, title, SLOT_START, SLOT_END, false, false);

class InMemoryCalendarPort implements CalendarPort {
  readonly deletions: { calendar: CalendarRef; eventId: string }[] = [];
  readonly colorChanges: {
    calendar: CalendarRef;
    eventId: string;
    color: CalendarEventColor;
  }[] = [];

  constructor(
    private readonly listings: { own: CalendarEvent[]; hub: CalendarEvent[] },
  ) {}

  exists(): boolean {
    return true;
  }

  listTimedEvents(calendar: CalendarRef): CalendarEvent[] {
    return calendar.type === 'own'
      ? [...this.listings.own]
      : [...this.listings.hub];
  }

  deleteEvent(calendar: CalendarRef, eventId: string): void {
    this.deletions.push({ calendar, eventId });
  }

  setEventColor(
    calendar: CalendarRef,
    eventId: string,
    color: CalendarEventColor,
  ): void {
    this.colorChanges.push({ calendar, eventId, color });
  }

  deletedIdsOn(calendarType: CalendarRef['type']): string[] {
    return this.deletions
      .filter((deletion) => deletion.calendar.type === calendarType)
      .map((deletion) => deletion.eventId)
      .sort();
  }
}

class InMemoryHoldPlaceholderPort implements HoldPlaceholderPort {
  readonly creations: {
    calendar: CalendarRef;
    placeholder: HoldPlaceholder;
  }[] = [];

  listICalUidsWithInvalidReminders(): string[] {
    return [];
  }

  createHoldPlaceholder(
    calendar: CalendarRef,
    placeholder: HoldPlaceholder,
  ): void {
    this.creations.push({ calendar, placeholder });
  }

  createdTitlesOn(calendarType: CalendarRef['type']): string[] {
    return this.creations
      .filter((creation) => creation.calendar.type === calendarType)
      .map((creation) => creation.placeholder.title);
  }
}

class InMemoryConfigPort implements ConfigPort {
  constructor(private readonly values: Record<string, string>) {}

  getRequired(key: string): string {
    const value = this.values[key];
    if (value === undefined) {
      throw new Error(`Required Script Property "${key}" is not set`);
    }
    return value;
  }
}

class InMemoryLogPort implements LogPort {
  readonly messages: string[] = [];

  error(message: string): void {
    this.messages.push(message);
  }
}

const runSync = (
  listings: { own: CalendarEvent[]; hub: CalendarEvent[] },
  domain: string = OWN_ACCOUNT_EMAIL,
) => {
  const calendarPort = new InMemoryCalendarPort(listings);
  const holdPlaceholderPort = new InMemoryHoldPlaceholderPort();
  const configPort = new InMemoryConfigPort(CONFIG);
  const logPort = new InMemoryLogPort();
  new CalendarHoldMirrorSyncUseCase(
    calendarPort,
    holdPlaceholderPort,
    configPort,
    logPort,
  ).execute(NOW, domain);
  return { calendarPort, holdPlaceholderPort, logPort };
};

describe('CalendarHoldMirrorSyncUseCase acceptance', () => {
  it('deletes a withdrawn sync-created meeting-ok placeholder but keeps an unmarked meeting-ok event', () => {
    const { calendarPort, holdPlaceholderPort } = runSync({
      own: [
        new CalendarEvent(
          'own-created-placeholder',
          CONFIG.MEETING_OK_TITLE,
          SLOT_START,
          SLOT_END,
          false,
          false,
          true,
        ),
        ownSourceEvent('own-unmarked-meeting-ok', CONFIG.MEETING_OK_TITLE),
      ],
      hub: [],
    });

    expect({
      deletedIds: calendarPort.deletedIdsOn('own'),
      createdTitles: holdPlaceholderPort.createdTitlesOn('own'),
    }).toEqual({
      deletedIds: ['own-created-placeholder'],
      createdTitles: [],
    });
  });

  describe('duplicate placeholders whose source event still exists', () => {
    it.each([
      {
        name: 'keeps the single copy with the smallest id and deletes the rest',
        ownEvents: [ownSourceEvent('own-standup')],
        hubEvents: [
          hubPlaceholderTitled(
            'evt-2',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
          hubPlaceholderTitled(
            'evt-1',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
        ],
        expectedHubDeletedIds: ['evt-2'],
        expectedHubCreatedTitles: [],
      },
      {
        name: 'keeps the smallest string id among three copies regardless of listing position',
        ownEvents: [ownSourceEvent('own-standup')],
        hubEvents: [
          hubPlaceholderTitled(
            'evt-3',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
          hubPlaceholderTitled(
            'evt-1',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
          hubPlaceholderTitled(
            'evt-2',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
        ],
        expectedHubDeletedIds: ['evt-2', 'evt-3'],
        expectedHubCreatedTitles: [],
      },
    ])(
      '$name',
      ({
        ownEvents,
        hubEvents,
        expectedHubDeletedIds,
        expectedHubCreatedTitles,
      }) => {
        const { calendarPort, holdPlaceholderPort } = runSync({
          own: ownEvents,
          hub: hubEvents,
        });

        expect({
          hubDeletedIds: calendarPort.deletedIdsOn('hub'),
          hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
        }).toEqual({
          hubDeletedIds: expectedHubDeletedIds,
          hubCreatedTitles: expectedHubCreatedTitles,
        });
      },
    );
  });

  describe('kept copy does not depend on hub listing order', () => {
    const listingOrders: string[][] = [
      ['evt-9', 'evt-10', 'evt-2'],
      ['evt-9', 'evt-2', 'evt-10'],
      ['evt-10', 'evt-9', 'evt-2'],
      ['evt-10', 'evt-2', 'evt-9'],
      ['evt-2', 'evt-9', 'evt-10'],
      ['evt-2', 'evt-10', 'evt-9'],
    ];

    it.each(
      listingOrders.map((order) => ({
        name: `keeps evt-10 when the hub lists the copies as ${order.join(', ')}`,
        order,
      })),
    )('$name', ({ order }) => {
      const hubEvents = order.map((id) =>
        hubPlaceholderTitled(
          id,
          placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
        ),
      );
      const { calendarPort } = runSync({
        own: [ownSourceEvent('own-standup')],
        hub: hubEvents,
      });

      const deletedIds = calendarPort.deletedIdsOn('hub');
      const keptIds = order.filter((id) => !deletedIds.includes(id));

      expect({ deletedIds, keptIds }).toEqual({
        deletedIds: ['evt-2', 'evt-9'],
        keptIds: ['evt-10'],
      });
    });
  });

  describe('duplicate placeholders whose source event no longer exists', () => {
    it.each([
      {
        name: 'deletes every copy when the own calendar has no source event',
        ownEvents: [],
        hubEvents: [
          hubPlaceholder('evt-1', OWN_ACCOUNT_EMAIL),
          hubPlaceholder('evt-2', OWN_ACCOUNT_EMAIL),
        ],
        expectedHubDeletedIds: ['evt-1', 'evt-2'],
      },
      {
        name: 'deletes every copy when the own calendar only holds an unrelated event',
        ownEvents: [ownSourceEvent('own-lunch', 'Lunch')],
        hubEvents: [
          hubPlaceholder('evt-1', OWN_ACCOUNT_EMAIL),
          hubPlaceholder('evt-2', OWN_ACCOUNT_EMAIL),
          hubPlaceholder('evt-3', OWN_ACCOUNT_EMAIL),
        ],
        expectedHubDeletedIds: ['evt-1', 'evt-2', 'evt-3'],
      },
    ])('$name', ({ ownEvents, hubEvents, expectedHubDeletedIds }) => {
      const { calendarPort } = runSync({
        own: ownEvents,
        hub: hubEvents,
      });

      expect(calendarPort.deletedIdsOn('hub')).toEqual(expectedHubDeletedIds);
    });
  });

  describe('placeholders of another account on the hub', () => {
    it.each([
      {
        name: 'does not delete duplicated placeholders of another account when the own source is absent',
        ownEvents: [],
        hubEvents: [
          hubPlaceholder('other-1', OTHER_DOMAIN),
          hubPlaceholder('other-2', OTHER_DOMAIN),
        ],
        expectedHubDeletedIds: [],
      },
      {
        name: 'does not delete duplicated placeholders of another account when the own source exists',
        ownEvents: [ownSourceEvent('own-standup')],
        hubEvents: [
          hubPlaceholder('other-1', OTHER_DOMAIN),
          hubPlaceholder('other-2', OTHER_DOMAIN),
        ],
        expectedHubDeletedIds: [],
      },
      {
        name: 'keeps another account same-domain legacy titled placeholders',
        ownEvents: [ownSourceEvent('own-standup')],
        hubEvents: [
          hubPlaceholderTitled(
            'other-legacy',
            legacyPlaceholderTitle('Other account meeting'),
          ),
        ],
        expectedHubDeletedIds: [],
      },
      {
        name: 'deletes only this account duplicates and leaves duplicated placeholders of another account',
        ownEvents: [ownSourceEvent('own-standup')],
        hubEvents: [
          hubPlaceholderTitled(
            'evt-1',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
          hubPlaceholderTitled(
            'evt-2',
            placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
          ),
          hubPlaceholder('other-1', OTHER_DOMAIN),
          hubPlaceholder('other-2', OTHER_DOMAIN),
        ],
        expectedHubDeletedIds: ['evt-2'],
      },
    ])('$name', ({ ownEvents, hubEvents, expectedHubDeletedIds }) => {
      const { calendarPort } = runSync({
        own: ownEvents,
        hub: hubEvents,
      });

      expect(calendarPort.deletedIdsOn('hub')).toEqual(expectedHubDeletedIds);
    });
  });

  describe('pull side with duplicated HOLD placeholders on the own calendar', () => {
    it('deletes neither duplicate and creates no placeholder on the own calendar when the hub event still exists', () => {
      const hubEvent = new CalendarEvent(
        'hub-external',
        'External Sync',
        SLOT_START,
        SLOT_END,
        false,
        false,
      );
      const ownHolds = [
        new CalendarEvent(
          'own-hold-a',
          HOLD_TAG,
          SLOT_START,
          SLOT_END,
          false,
          false,
        ),
        new CalendarEvent(
          'own-hold-b',
          HOLD_TAG,
          SLOT_START,
          SLOT_END,
          false,
          false,
        ),
      ];
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: ownHolds,
        hub: [hubEvent],
      });

      expect({
        ownDeletedIds: calendarPort.deletedIdsOn('own'),
        ownCreatedTitles: holdPlaceholderPort.createdTitlesOn('own'),
      }).toEqual({
        ownDeletedIds: [],
        ownCreatedTitles: [],
      });
    });
  });

  describe('titled push placeholders', () => {
    it('does not push the meeting-ok placeholder and still pushes a normal own event', () => {
      const { holdPlaceholderPort } = runSync({
        own: [
          ownSourceEvent('own-meeting-ok', CONFIG.MEETING_OK_TITLE),
          ownSourceEvent('own-team-sync', 'Team sync'),
        ],
        hub: [],
      });

      expect(holdPlaceholderPort.createdTitlesOn('hub')).toEqual([
        placeholderTitle(OWN_ACCOUNT_EMAIL, 'Team sync'),
      ]);
    });

    it('creates a hub placeholder containing the own event title', () => {
      const { holdPlaceholderPort } = runSync({
        own: [ownSourceEvent('own-team-sync', 'Team sync')],
        hub: [],
      });

      expect(holdPlaceholderPort.createdTitlesOn('hub')).toEqual([
        placeholderTitle(OWN_ACCOUNT_EMAIL, 'Team sync'),
      ]);
    });

    it('creates separate hub placeholders for same-time own events with different titles', () => {
      const { holdPlaceholderPort } = runSync({
        own: [
          ownSourceEvent('own-alpha', 'Alpha'),
          ownSourceEvent('own-beta', 'Beta'),
        ],
        hub: [],
      });

      expect(holdPlaceholderPort.createdTitlesOn('hub')).toEqual([
        placeholderTitle(OWN_ACCOUNT_EMAIL, 'Alpha'),
        placeholderTitle(OWN_ACCOUNT_EMAIL, 'Beta'),
      ]);
    });

    it('replaces a matching legacy titled hub placeholder with the source event title', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [ownSourceEvent('own-standup')],
        hub: [
          hubPlaceholderTitled('evt-1', legacyPlaceholderTitle(SOURCE_TITLE)),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
        ownDeletedIds: calendarPort.deletedIdsOn('own'),
        ownCreatedTitles: holdPlaceholderPort.createdTitlesOn('own'),
      }).toEqual({
        hubDeletedIds: ['evt-1'],
        hubCreatedTitles: [placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE)],
        ownDeletedIds: [],
        ownCreatedTitles: [],
      });
    });
  });

  describe('migration of legacy placeholders whose source event still exists', () => {
    it.each([
      {
        name: 'replaces a legacy placeholder whose source title is a plain word',
        sourceTitle: 'Standup',
      },
      {
        name: 'replaces a legacy placeholder whose source title contains spaces',
        sourceTitle: 'Weekly scrum planning',
      },
      {
        name: 'replaces a legacy placeholder whose source title contains #',
        sourceTitle: 'Client #42 review',
      },
    ])('$name', ({ sourceTitle }) => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [ownSourceEvent('own-meeting', sourceTitle)],
        hub: [
          hubPlaceholderTitled('legacy-1', legacyPlaceholderTitle(sourceTitle)),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: ['legacy-1'],
        hubCreatedTitles: [placeholderTitle(OWN_ACCOUNT_EMAIL, sourceTitle)],
      });
    });

    it('replaces an own legacy placeholder after the source event is renamed', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [ownSourceEvent('own-renamed', 'Renamed')],
        hub: [
          hubPlaceholderTitled(
            'legacy-old-title',
            legacyPlaceholderTitle('Old title'),
            [OWN_ACCOUNT_EMAIL],
          ),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: ['legacy-old-title'],
        hubCreatedTitles: [placeholderTitle(OWN_ACCOUNT_EMAIL, 'Renamed')],
      });
    });
  });

  describe('migration of orphan legacy placeholders', () => {
    it('deletes an own legacy placeholder when its source event was deleted', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [],
        hub: [
          hubPlaceholderTitled(
            'legacy-deleted',
            legacyPlaceholderTitle('Gone'),
            [OWN_ACCOUNT_EMAIL],
          ),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: ['legacy-deleted'],
        hubCreatedTitles: [],
      });
    });

    it('does not delete an orphan legacy placeholder created by another account on the same domain', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [],
        hub: [
          hubPlaceholderTitled('legacy-other', legacyPlaceholderTitle('Gone'), [
            'another@example.com',
          ]),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: [],
        hubCreatedTitles: [],
      });
    });

    it('keeps a titled legacy placeholder whose source event no longer exists', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [],
        hub: [
          hubPlaceholderTitled('legacy-gone', legacyPlaceholderTitle('Gone')),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: [],
        hubCreatedTitles: [],
      });
    });

    it('does not delete the exact title-less legacy placeholder', () => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [],
        hub: [
          hubPlaceholderTitled(
            'legacy-titleless',
            titlelessLegacyPlaceholderTitle(),
          ),
        ],
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: [],
        hubCreatedTitles: [],
      });
    });
  });

  describe('legacy duplicates with different titles at the same time range', () => {
    it.each([
      {
        name: 'two legacy titles where the own event matches the first',
        ownTitle: 'Standup',
        legacyTitles: ['Standup', 'Weekly scrum planning'],
      },
      {
        name: 'two legacy titles where the own event matches the second',
        ownTitle: 'Lunch',
        legacyTitles: ['Client #42 review', 'Lunch'],
      },
    ])('$name', ({ ownTitle, legacyTitles }) => {
      const { calendarPort, holdPlaceholderPort } = runSync({
        own: [ownSourceEvent('own-meeting', ownTitle)],
        hub: legacyTitles.map((sourceTitle, index) =>
          hubPlaceholder(`legacy-${index + 1}`, OWN_ACCOUNT_EMAIL, sourceTitle),
        ),
      });

      expect({
        hubDeletedIds: calendarPort.deletedIdsOn('hub'),
        hubCreatedTitles: holdPlaceholderPort.createdTitlesOn('hub'),
      }).toEqual({
        hubDeletedIds: [
          `legacy-${legacyTitles.findIndex((title) => title !== ownTitle) + 1}`,
        ],
        hubCreatedTitles: [],
      });
    });
  });

  describe('pull direction for new-format and legacy holds', () => {
    it.each([
      {
        name: 'does not mirror the own domain new-format placeholder back to the own calendar',
        hubTitle: placeholderTitle(OWN_ACCOUNT_EMAIL, SOURCE_TITLE),
        expectedOwnCreatedTitles: [],
      },
      {
        name: 'mirrors another domain hold as a plain hold',
        hubTitle: `${HOLD_TAG} other.com Standup`,
        expectedOwnCreatedTitles: [HOLD_TAG],
      },
      {
        name: 'does not mirror the own domain legacy titled placeholder',
        hubTitle: legacyPlaceholderTitle(SOURCE_TITLE),
        expectedOwnCreatedTitles: [],
      },
      {
        name: 'does not mirror the own domain title-less legacy placeholder',
        hubTitle: titlelessLegacyPlaceholderTitle(),
        expectedOwnCreatedTitles: [],
      },
    ])('$name', ({ hubTitle, expectedOwnCreatedTitles }) => {
      const { holdPlaceholderPort } = runSync({
        own: [],
        hub: [hubPlaceholderTitled('hub-hold', hubTitle)],
      });

      expect(holdPlaceholderPort.createdTitlesOn('own')).toEqual(
        expectedOwnCreatedTitles,
      );
    });
  });
});
