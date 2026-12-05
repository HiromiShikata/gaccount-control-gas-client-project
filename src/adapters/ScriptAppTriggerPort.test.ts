import { ScriptAppTriggerPort } from './ScriptAppTriggerPort';

type TriggerFake = {
  getHandlerFunction: () => string;
};

type TriggerBuilderFake = {
  timeBased: () => TriggerBuilderFake;
  everyMinutes: (minutes: number) => TriggerBuilderFake;
  create: () => object;
};

const installScriptAppFake = (
  triggers: TriggerFake[],
  operations: string[],
): void => {
  const triggerBuilder: TriggerBuilderFake = {
    timeBased: jest.fn((): TriggerBuilderFake => {
      operations.push('timeBased');
      return triggerBuilder;
    }),
    everyMinutes: jest.fn((minutes: number): TriggerBuilderFake => {
      operations.push(`everyMinutes:${minutes}`);
      return triggerBuilder;
    }),
    create: jest.fn((): object => {
      operations.push('create');
      return {};
    }),
  };
  (globalThis as unknown as Record<string, unknown>).ScriptApp = {
    getProjectTriggers: jest.fn(() => triggers),
    deleteTrigger: jest.fn((trigger: TriggerFake) => {
      operations.push(`delete:${trigger.getHandlerFunction()}`);
    }),
    newTrigger: jest.fn((handler: string) => {
      operations.push(`newTrigger:${handler}`);
      return triggerBuilder;
    }),
  };
};

const trigger = (handler: string): TriggerFake => ({
  getHandlerFunction: () => handler,
});

describe('ScriptAppTriggerPort', () => {
  afterEach(() => {
    delete (globalThis as unknown as Record<string, unknown>).ScriptApp;
  });

  it('deletes every sync trigger and keeps other handlers untouched', () => {
    const operations: string[] = [];
    const triggers = [trigger('sync'), trigger('other'), trigger('sync')];
    installScriptAppFake(triggers, operations);

    new ScriptAppTriggerPort().deleteSyncTriggers();

    expect(operations).toEqual(['delete:sync', 'delete:sync']);
  });

  it('creates one sync trigger every 15 minutes', () => {
    const operations: string[] = [];
    installScriptAppFake([], operations);

    new ScriptAppTriggerPort().createSyncTrigger();

    expect(operations).toEqual([
      'newTrigger:sync',
      'timeBased',
      'everyMinutes:15',
      'create',
    ]);
  });

  it('deletes all existing sync triggers before creating the replacement', () => {
    const operations: string[] = [];
    installScriptAppFake(
      [trigger('sync'), trigger('other'), trigger('sync')],
      operations,
    );

    new ScriptAppTriggerPort().replaceSyncTriggers();

    expect(operations).toEqual([
      'delete:sync',
      'delete:sync',
      'newTrigger:sync',
      'timeBased',
      'everyMinutes:15',
      'create',
    ]);
  });
});
