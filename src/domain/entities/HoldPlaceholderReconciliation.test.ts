import { CalendarEvent } from './CalendarEvent';
import {
  LEGACY_PREP_TAG,
  LEGACY_SUMMARY_TAG,
  PREP_TAG,
  SUMMARY_TAG,
} from './CalendarEventTags';
import { ExistingHoldPlaceholder } from './ExistingHoldPlaceholder';
import { HoldPlaceholder } from './HoldPlaceholder';
import {
  HOLD_TAG,
  HoldPlaceholderReconciliation,
} from './HoldPlaceholderReconciliation';

const timedEvent = (
  id: string,
  title: string,
  startAt: Date,
  endAt: Date,
  overrides: {
    isAllDay?: boolean;
    isDeclined?: boolean;
    creatorEmails?: readonly string[];
  } = {},
): CalendarEvent =>
  Object.assign(
    new CalendarEvent(
      id,
      title,
      startAt,
      endAt,
      overrides.isAllDay ?? false,
      overrides.isDeclined ?? false,
    ),
    { creatorEmails: overrides.creatorEmails ?? [] },
  );

const OWN_ACCOUNT_EMAIL = 'owner@example.com';
const MEETING_OK_TAG = '#meeting-ok';
const MEETING_OK_TITLE = 'Available for meeting';
const START = new Date('2020-01-01T09:00:00Z');
const END = new Date('2020-01-01T09:30:00Z');

describe('HoldPlaceholderReconciliation', () => {
  describe('computePushDesiredPlaceholders', () => {
    it.each([
      { name: 'a plain title', sourceTitle: 'Team sync' },
      {
        name: 'a title containing spaces',
        sourceTitle: 'Weekly scrum planning',
      },
      { name: 'a title containing #', sourceTitle: 'Client #42 review' },
    ])(
      'includes the source title in the hub placeholder for $name',
      ({ sourceTitle }) => {
        const desired =
          HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
            [timedEvent('a', sourceTitle, START, END)],
            [],
            OWN_ACCOUNT_EMAIL,
            MEETING_OK_TITLE,
          );
        expect(desired).toEqual([
          new HoldPlaceholder(
            `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} ${sourceTitle}`,
            START,
            END,
          ),
        ]);
      },
    );

    it.each([
      {
        name: 'skips the meeting-ok title and keeps another own event',
        ownEvents: [
          timedEvent('meeting-ok', MEETING_OK_TITLE, START, END),
          timedEvent('standup', 'Standup', START, END),
        ],
        expectedTitles: [`${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`],
      },
    ])('$name', ({ ownEvents, expectedTitles }) => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          ownEvents,
          [],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );

      expect(desired).toEqual(
        expectedTitles.map((title) => new HoldPlaceholder(title, START, END)),
      );
    });

    it('skips all-day events', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Offsite', START, END, { isAllDay: true })],
          [],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it('skips events already tagged as a hold', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', `${HOLD_TAG} other.com Meeting`, START, END)],
          [],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it('skips declined events', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Standup', START, END, { isDeclined: true })],
          [],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it.each([
      {
        name: 'same title',
        titles: ['Alpha', 'Alpha'],
        expectedTitles: [`${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Alpha`],
      },
      {
        name: 'different titles',
        titles: ['Alpha', 'Beta'],
        expectedTitles: [
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Alpha`,
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Beta`,
        ],
      },
    ])(
      'keeps one placeholder per distinct source title for events with the same slot and $name',
      ({ titles, expectedTitles }) => {
        const desired =
          HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
            titles.map((title, index) =>
              timedEvent(String(index), title, START, END),
            ),
            [],
            OWN_ACCOUNT_EMAIL,
            MEETING_OK_TITLE,
          );
        expect(desired).toEqual(
          expectedTitles.map((title) => new HoldPlaceholder(title, START, END)),
        );
      },
    );

    it('deduplicates placeholders sharing start, end, and title', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [
            timedEvent('a', 'Standup', START, END),
            timedEvent('b', 'Standup', START, END),
          ],
          [],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });

    it('excludes an own event already present as a direct non-hold invite on the hub at the exact same time', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Weekly scrum planning', START, END)],
          [timedEvent('h', 'Weekly scrum planning', START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it('still produces the placeholder when no hub event occupies the exact same time range', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Standup', START, END)],
          [
            timedEvent(
              'h',
              'Unrelated meeting',
              new Date('2020-01-01T10:00:00Z'),
              new Date('2020-01-01T10:30:00Z'),
            ),
          ],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });

    it('still produces the placeholder when the coinciding hub event is itself a hold placeholder', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Standup', START, END)],
          [timedEvent('h', `${HOLD_TAG} other.com Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });

    it('still produces the placeholder when the coinciding hub event is declined', () => {
      const desired =
        HoldPlaceholderReconciliation.computePushDesiredPlaceholders(
          [timedEvent('a', 'Standup', START, END)],
          [timedEvent('h', 'Standup', START, END, { isDeclined: true })],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });
  });

  describe('computePullDesiredPlaceholders', () => {
    it('maps hub timed events to plain hold placeholders on the own calendar', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', 'External Sync', START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('uses the meeting-ok title when the hub event contains the meeting-ok tag', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `Coffee chat ${MEETING_OK_TAG}`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([
        new HoldPlaceholder(MEETING_OK_TITLE, START, END),
      ]);
    });

    it('skips all-day events', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', 'External Sync', START, END, { isAllDay: true })],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it('skips this domain own holds already present on the hub', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL}`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it.each([
      `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
      `${HOLD_TAG} example.com Standup`,
      `${HOLD_TAG} example.com`,
    ])('does not mirror %s onto the own calendar', (title) => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', title, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );

      expect(desired).toEqual([]);
    });

    it('mirrors holds belonging to other domains as plain holds', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${HOLD_TAG} other.com Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('skips declined events', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', 'External Sync', START, END, { isDeclined: true })],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([]);
    });

    it('skips hub prep buffer events to prevent mirroring them to the own calendar', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${PREP_TAG} Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('skips hub summary buffer events to prevent mirroring them to the own calendar', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${SUMMARY_TAG} Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('skips legacy bracket-format hub prep events to prevent mirroring them to the own calendar', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${LEGACY_PREP_TAG} Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('skips legacy bracket-format hub summary events to prevent mirroring them to the own calendar', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [timedEvent('a', `${LEGACY_SUMMARY_TAG} Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });

    it('deduplicates placeholders sharing start, end, and title', () => {
      const desired =
        HoldPlaceholderReconciliation.computePullDesiredPlaceholders(
          [
            timedEvent('a', 'External Sync', START, END),
            timedEvent('b', 'Other Sync', START, END),
          ],
          OWN_ACCOUNT_EMAIL,
          MEETING_OK_TAG,
          MEETING_OK_TITLE,
        );
      expect(desired).toEqual([new HoldPlaceholder(HOLD_TAG, START, END)]);
    });
  });

  describe('selectPushExistingPlaceholders', () => {
    it('selects a titled legacy placeholder created by this account even without a source event', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [
            timedEvent(
              'legacy',
              `${HOLD_TAG} example.com Standup`,
              START,
              END,
              { creatorEmails: [OWN_ACCOUNT_EMAIL] },
            ),
          ],
          OWN_ACCOUNT_EMAIL,
          [],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([
        new ExistingHoldPlaceholder(
          'legacy',
          `${HOLD_TAG} example.com Standup`,
          START,
          END,
        ),
      ]);
    });

    it('does not select a titled legacy placeholder created by another account', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [
            timedEvent(
              'legacy',
              `${HOLD_TAG} example.com Standup`,
              START,
              END,
              { creatorEmails: ['another@example.com'] },
            ),
          ],
          OWN_ACCOUNT_EMAIL,
          [],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([]);
    });

    it('does not select a titled legacy placeholder without creator information', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [timedEvent('legacy', `${HOLD_TAG} example.com Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          [],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([]);
    });

    it('does not claim another account on the same domain or a longer domain', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [
            timedEvent(
              'same-domain',
              `${HOLD_TAG} other@example.com Standup`,
              START,
              END,
            ),
            timedEvent(
              'longer-domain',
              `${HOLD_TAG} owner@example.com.au Standup`,
              START,
              END,
            ),
            timedEvent(
              'own',
              `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
              START,
              END,
            ),
          ],
          OWN_ACCOUNT_EMAIL,
          [timedEvent('own', 'Standup', START, END)],
          MEETING_OK_TITLE,
        );

      expect(existing.map((placeholder) => placeholder.id)).toEqual(['own']);
    });

    it('selects legacy own-domain placeholders for migration', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [timedEvent('legacy', `${HOLD_TAG} example.com Standup`, START, END)],
          OWN_ACCOUNT_EMAIL,
          [timedEvent('own', 'Standup', START, END)],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([
        new ExistingHoldPlaceholder(
          'legacy',
          `${HOLD_TAG} example.com Standup`,
          START,
          END,
        ),
      ]);
    });

    it('selects new-format placeholders and matching legacy placeholders only', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [
            timedEvent(
              'a',
              `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
              START,
              END,
            ),
            timedEvent('b', `${HOLD_TAG} other.com Standup`, START, END),
            timedEvent('c', 'External Sync', START, END),
          ],
          OWN_ACCOUNT_EMAIL,
          [timedEvent('own', 'Standup', START, END)],
          MEETING_OK_TITLE,
        );
      expect(existing).toEqual([
        new ExistingHoldPlaceholder(
          'a',
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });

    it('keeps same-domain legacy placeholders that match no own event', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [
            timedEvent(
              'a',
              `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
              START,
              END,
            ),
            timedEvent('b', `${HOLD_TAG} example.com Other`, START, END),
          ],
          OWN_ACCOUNT_EMAIL,
          [timedEvent('own', 'Standup', START, END)],
          MEETING_OK_TITLE,
        );
      expect(existing).toEqual([
        new ExistingHoldPlaceholder(
          'a',
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`,
          START,
          END,
        ),
      ]);
    });

    it.each([
      {
        name: 'all-day event',
        ownEvents: [
          timedEvent('own', 'Standup', START, END, { isAllDay: true }),
        ],
      },
      {
        name: 'hold-tagged event',
        ownEvents: [timedEvent('own', `${HOLD_TAG} Standup`, START, END)],
      },
      {
        name: 'declined event',
        ownEvents: [
          timedEvent('own', 'Standup', START, END, { isDeclined: true }),
        ],
      },
    ])(
      'does not claim a legacy title matched only by a filtered $name',
      ({ ownEvents }) => {
        const existing =
          HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
            [
              timedEvent(
                'legacy',
                `${HOLD_TAG} example.com Standup`,
                START,
                END,
              ),
            ],
            OWN_ACCOUNT_EMAIL,
            ownEvents,
            MEETING_OK_TITLE,
          );

        expect(existing).toEqual([]);
      },
    );

    it('does not claim the exact title-less legacy placeholder for the account domain', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPushExistingPlaceholders(
          [timedEvent('legacy', `${HOLD_TAG} example.com`, START, END)],
          OWN_ACCOUNT_EMAIL,
          [],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([]);
    });
  });

  describe('selectPullExistingPlaceholders', () => {
    it('selects a sync-created meeting-ok placeholder', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPullExistingPlaceholders(
          [
            new CalendarEvent(
              'meeting-ok-created',
              MEETING_OK_TITLE,
              START,
              END,
              false,
              false,
              true,
            ),
          ],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([
        new ExistingHoldPlaceholder(
          'meeting-ok-created',
          MEETING_OK_TITLE,
          START,
          END,
          true,
        ),
      ]);
    });

    it('selects only own events whose title starts with the hold tag', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPullExistingPlaceholders(
          [
            timedEvent('a', HOLD_TAG, START, END),
            timedEvent('b', 'Standup', START, END),
          ],
          MEETING_OK_TITLE,
        );
      expect(existing).toEqual([
        new ExistingHoldPlaceholder('a', HOLD_TAG, START, END),
      ]);
    });

    it('selects the configured meeting-ok title as an existing placeholder', () => {
      const existing =
        HoldPlaceholderReconciliation.selectPullExistingPlaceholders(
          [timedEvent('meeting-ok', MEETING_OK_TITLE, START, END)],
          MEETING_OK_TITLE,
        );

      expect(existing).toEqual([]);
    });
  });

  describe('reconcile', () => {
    it('creates desired placeholders that do not yet exist', () => {
      const desired = [new HoldPlaceholder(HOLD_TAG, START, END)];
      const result = HoldPlaceholderReconciliation.reconcile(desired, []);
      expect(result.toCreate).toEqual([
        new HoldPlaceholder(HOLD_TAG, START, END),
      ]);
      expect(result.toDelete).toEqual([]);
    });

    it('deletes stale existing placeholders no longer desired', () => {
      const stale = new ExistingHoldPlaceholder(
        'stale',
        `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Old`,
        START,
        END,
      );
      const result = HoldPlaceholderReconciliation.reconcile([], [stale]);
      expect(result.toCreate).toEqual([]);
      expect(result.toDelete).toEqual([stale]);
    });

    it('keeps a placeholder that already exists with the same start, end, and title', () => {
      const desired = [
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Team sync`,
          START,
          END,
        ),
      ];
      const existing = [
        new ExistingHoldPlaceholder(
          'keep',
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Team sync`,
          START,
          END,
        ),
      ];
      const result = HoldPlaceholderReconciliation.reconcile(desired, existing);
      expect(result.toCreate).toEqual([]);
      expect(result.toDelete).toEqual([]);
    });

    it('migrates a legacy domain-only placeholder to the titled placeholder', () => {
      const desired = [
        new HoldPlaceholder(
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Team sync`,
          START,
          END,
        ),
      ];
      const legacy = new ExistingHoldPlaceholder(
        'legacy',
        `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL}`,
        START,
        END,
      );
      const result = HoldPlaceholderReconciliation.reconcile(desired, [legacy]);
      expect(result.toCreate).toEqual(desired);
      expect(result.toDelete).toEqual([legacy]);
    });

    it('treats a title change as a stale delete plus a fresh create', () => {
      const desired = [
        new HoldPlaceholder(`${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} New`, START, END),
      ];
      const existing = [
        new ExistingHoldPlaceholder(
          'old',
          `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Old`,
          START,
          END,
        ),
      ];
      const result = HoldPlaceholderReconciliation.reconcile(desired, existing);
      expect(result.toCreate).toEqual([
        new HoldPlaceholder(`${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} New`, START, END),
      ]);
      expect(result.toDelete).toEqual([existing[0]]);
    });

    it('deduplicates the create list by start, end, and title', () => {
      const desired = [
        new HoldPlaceholder(HOLD_TAG, START, END),
        new HoldPlaceholder(HOLD_TAG, START, END),
      ];
      const result = HoldPlaceholderReconciliation.reconcile(desired, []);
      expect(result.toCreate).toEqual([
        new HoldPlaceholder(HOLD_TAG, START, END),
      ]);
    });
  });
});

describe('HoldPlaceholderReconciliation.separateDuplicateExistingPlaceholders', () => {
  const T1 = new Date('2020-01-01T09:00:00Z');
  const T2 = new Date('2020-01-01T10:00:00Z');
  const placeholder = (id: string, title: string, startAt: Date) =>
    new ExistingHoldPlaceholder(id, title, startAt, END);

  it('keeps the smallest id per dedup key and reports the rest as duplicates', () => {
    const cases: {
      name: string;
      existing: ExistingHoldPlaceholder[];
      keptIds: string[];
      duplicateIds: string[];
    }[] = [
      { name: 'no placeholders', existing: [], keptIds: [], duplicateIds: [] },
      {
        name: 'a single placeholder',
        existing: [placeholder('a', HOLD_TAG, T1)],
        keptIds: ['a'],
        duplicateIds: [],
      },
      {
        name: 'two copies of one key, larger id first',
        existing: [
          placeholder('b', HOLD_TAG, T1),
          placeholder('a', HOLD_TAG, T1),
        ],
        keptIds: ['a'],
        duplicateIds: ['b'],
      },
      {
        name: 'three copies of one key in arbitrary order',
        existing: [
          placeholder('c', HOLD_TAG, T1),
          placeholder('a', HOLD_TAG, T1),
          placeholder('b', HOLD_TAG, T1),
        ],
        keptIds: ['a'],
        duplicateIds: ['b', 'c'],
      },
      {
        name: 'distinct start times are distinct keys',
        existing: [
          placeholder('a', HOLD_TAG, T1),
          placeholder('b', HOLD_TAG, T2),
        ],
        keptIds: ['a', 'b'],
        duplicateIds: [],
      },
      {
        name: 'distinct titles are distinct keys',
        existing: [
          placeholder('a', HOLD_TAG, T1),
          placeholder('b', `${HOLD_TAG} ${OWN_ACCOUNT_EMAIL} Standup`, T1),
        ],
        keptIds: ['a', 'b'],
        duplicateIds: [],
      },
      {
        name: 'duplicates of two keys are resolved per key',
        existing: [
          placeholder('d', HOLD_TAG, T2),
          placeholder('a', HOLD_TAG, T1),
          placeholder('c', HOLD_TAG, T2),
          placeholder('b', HOLD_TAG, T1),
        ],
        keptIds: ['a', 'c'],
        duplicateIds: ['b', 'd'],
      },
    ];
    for (const testCase of cases) {
      const result =
        HoldPlaceholderReconciliation.separateDuplicateExistingPlaceholders(
          testCase.existing,
        );
      expect({
        name: testCase.name,
        keptIds: result.kept.map((p) => p.id).sort(),
        duplicateIds: result.duplicates.map((p) => p.id).sort(),
      }).toEqual({
        name: testCase.name,
        keptIds: testCase.keptIds,
        duplicateIds: testCase.duplicateIds,
      });
    }
  });
});
