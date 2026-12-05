import './Code';

type Trigger = { getHandlerFunction: () => string };

describe('createTrigger', () => {
  it('replaces existing sync triggers with one fifteen-minute trigger', () => {
    const existingSyncTrigger: Trigger = {
      getHandlerFunction: () => 'sync',
    };
    const unrelatedTrigger: Trigger = {
      getHandlerFunction: () => 'otherFunction',
    };
    const create = jest.fn();
    const everyMinutes = jest.fn(() => ({ create }));
    const timeBased = jest.fn(() => ({ everyMinutes }));
    const getProjectTriggers = jest.fn(() => [
      existingSyncTrigger,
      unrelatedTrigger,
    ]);
    const deleteTrigger = jest.fn();

    (global as unknown as { ScriptApp: unknown }).ScriptApp = {
      getProjectTriggers,
      deleteTrigger,
      newTrigger: jest.fn(() => ({ timeBased })),
    };

    (global as unknown as { createTrigger: () => void }).createTrigger();

    expect(deleteTrigger).toHaveBeenCalledWith(existingSyncTrigger);
    expect(deleteTrigger).not.toHaveBeenCalledWith(unrelatedTrigger);
    expect(everyMinutes).toHaveBeenCalledWith(15);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
