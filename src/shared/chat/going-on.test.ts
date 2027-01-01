import { describe, expect, test } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { goingOn } from './going-on';

const each = (table: Record<string, string>) => test.each(Object.entries(table))('%s', (title, going) => { expect(goingOn(title)).toBe(going); });
const asWritten = (...titles: string[]) => test.each(titles)('%s', (title) => { expect(goingOn(title)).toBe(title); });

test('a title is read at once, however long its words are', () => {
  const title = `Check the ${'so-'.repeat(8000)}! and read times`;
  expect(took(() => goingOn(title), 60)).toBeLessThan(60);
  expect(goingOn(title)).toBe(title);
});

describe('what a command is for, as something going on', () => {
  each({
    'Run the cart tests': 'Running the cart tests',
    'Read src/cart/total.ts': 'Reading src/cart/total.ts',
    'Make a file': 'Making a file',
    'See what changed': 'Seeing what changed',
    'Get the last commits': 'Getting the last commits',
    'Commit the change': 'Committing the change',
    'Fix the types': 'Fixing the types',
    'Check out the branch': 'Checking out the branch',
    'Try the page in a browser': 'Trying the page in a browser',
    'Re-read the file': 'Re-reading the file',
    'Rerun the tests': 'Rerunning the tests',
    'Typecheck the project': 'Typechecking the project',
    'Type-check': 'Type-checking',
    'Fast-forward main': 'Fast-forwarding main',
    'List files of the cart': 'Listing files of the cart',
    'Debug the total': 'Debugging the total',
    'Log the requests': 'Logging the requests',
    Rebuild: 'Rebuilding'
  });

  describe('all of it, when it is more than one thing', () => {
    each({
      'Run the tests and check the output': 'Running the tests and checking the output',
      'Read and fix the file': 'Reading and fixing the file',
      'Stop the site, clean the folder, then start it again': 'Stopping the site, cleaning the folder, then starting it again',
      'Commit and push': 'Committing and pushing',
      'Build and test the app': 'Building and testing the app',
      'Format, lint and test': 'Formatting, linting and testing',
      'Show the file and list its imports': 'Showing the file and listing its imports',
      'Check whether it is up, then restart it': 'Checking whether it is up, then restarting it',
      'Run lint and check the output': 'Running lint and checking the output',
      'Fix the total and typecheck': 'Fixing the total and typechecking',
      'Fix the total and re-test': 'Fixing the total and re-testing',
      'Check whether it is up, restart it': 'Checking whether it is up, restarting it',
      'Change the total, then commit': 'Changing the total, then committing',
      'Read the total; typecheck': 'Reading the total; typechecking',
      'Show the page and what the site says': 'Showing the page and what the site says',
      'Change the total and in the tests its name': 'Changing the total and in the tests its name'
    });
  });

  describe('what only looks like another thing to do stays', () => {
    each({
      'List files and folders': 'Listing files and folders',
      'Run typecheck and lint': 'Running typecheck and lint',
      'Run typecheck, lint and tests': 'Running typecheck, lint and tests',
      'Run the cart tests and typecheck': 'Running the cart tests and typecheck',
      'Check link kinds and resolve/reveal handlers': 'Checking link kinds and resolve/reveal handlers',
      'Edit the page and run.sh': 'Editing the page and run.sh',
      'Read tabs-state and tabs-store': 'Reading tabs-state and tabs-store',
      'Find where the total and the tax are summed': 'Finding where the total and the tax are summed'
    });
  });

  describe('as Claude wrote it, when nobody can tell', () => {
    asWritten(
      'Show the build and test output', 'Run the tests and commit', 'Show read and write times', 'Find the file to read and edit', 'Check what changed and commit it', 'See if it runs and stop it',
      'Show the session and turn events', 'Read the restart, panel and list handling', 'Show the cancel and close buttons', 'Test the menu and copy', 'Show the last tag and commit',
      'Find a way to read and write it',
      // A verb unknown here: not half of it.
      'Write the tests and zigzag the rows', 'Zigzag the rows',
      'Test results', 'Build output of the site', 'Commit messages since the release', 'List of the open files'
    );
  });

  describe('as it is, when it begins with nothing to do', () => {
    asWritten('Cart tests', 'The last commits', 'Esegui i test', 'Lancia i test', 'Test del carrello', 'Commit e push', 'Import dei dati', 'Build de la app', 'Test des Warenkorbs', 'Format et lint du code', 'npm test', 'find . -name "*.ts"', 'make build', '', ' ', 'Reality check', 'Ready', 'Read/write times', 'Test.ts and its uses');
  });
});
