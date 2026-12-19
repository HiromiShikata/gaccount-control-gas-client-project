const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const scriptPath = path.join(__dirname, 'should-notify-deployment.sh');
const temporaryRepositories = [];

const runGit = (repository, ...args) =>
  childProcess.execFileSync('git', args, {
    cwd: repository,
    encoding: 'utf8',
  });

const repositoryWithCommits = (subjects) => {
  const repository = fs.mkdtempSync(
    path.join(os.tmpdir(), 'should-notify-deployment-'),
  );
  temporaryRepositories.push(repository);
  runGit(repository, 'init');
  runGit(repository, 'config', 'user.name', 'Test User');
  runGit(repository, 'config', 'user.email', 'test@example.com');
  const commits = [];
  for (const subject of subjects) {
    runGit(repository, 'commit', '--allow-empty', '-m', subject);
    commits.push(runGit(repository, 'rev-parse', 'HEAD').trim());
  }
  return { repository, commits };
};

afterAll(() => {
  for (const repository of temporaryRepositories) {
    fs.rmSync(repository, { recursive: true, force: true });
  }
});

describe('should-notify-deployment.sh', () => {
  it.each([
    {
      name: 'only autogen commits in range',
      subjects: [
        'base',
        'autogen: updated common files',
        'autogen: updated common files',
      ],
      beforeIndex: 0,
      expected: 'false',
    },
    {
      name: 'a source commit followed by an autogen commit',
      subjects: ['base', 'source change', 'autogen: updated common files'],
      beforeIndex: 0,
      expected: 'true',
    },
    {
      name: 'a single source commit',
      subjects: ['base', 'source change'],
      beforeIndex: 0,
      expected: 'true',
    },
    {
      name: 'a single autogen commit',
      subjects: ['base', 'autogen: updated common files'],
      beforeIndex: 0,
      expected: 'false',
    },
    {
      name: 'before all zeros',
      subjects: ['source change'],
      before: '0'.repeat(40),
      expected: 'true',
    },
    {
      name: 'before missing commit',
      subjects: ['source change'],
      before: 'f'.repeat(40),
      expected: 'true',
    },
    {
      name: 'before empty string',
      subjects: ['source change'],
      before: '',
      expected: 'true',
    },
    {
      name: 'empty range',
      subjects: ['base'],
      beforeIndex: 0,
      expected: 'false',
    },
    {
      name: 'after all zeros',
      subjects: ['base'],
      beforeIndex: 0,
      after: '0'.repeat(40),
      expected: 'false',
    },
    {
      name: 'force-push rewinds the default branch',
      subjects: ['base', 'A', 'B'],
      beforeIndex: 2,
      afterIndex: 1,
      expected: 'true',
    },
  ])(
    '$name',
    ({ subjects, beforeIndex, afterIndex, before, after, expected }) => {
      const { repository, commits } = repositoryWithCommits(subjects);
      const actualBefore = before ?? commits[beforeIndex];
      const actualAfter = after ?? commits[afterIndex ?? commits.length - 1];

      const output = childProcess.execFileSync(
        'bash',
        [scriptPath, actualBefore, actualAfter],
        { cwd: repository, encoding: 'utf8' },
      );

      expect(output.trim()).toBe(expected);
    },
  );
});
