import { afterEach, describe, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { dropText } from '../terminal/drop';
import { lineText } from './quoted';

afterEach(resetPlatformForTests);

describe('paths in a line for the shell', () => {
  test('on the Mac are as the terminal has them', () => {
    const all = ['/Users/me/a page.md', "/p/it's $5.txt", '/tmp/a\nrm -rf ~', '/tmp/x'];
    expect(lineText(all)).toBe("/Users/me/a\\ page.md /p/it\\'s\\ \\$5.txt /tmp/x ");
    expect(lineText(all)).toBe(dropText(all));
  });

  /** Of one, in the form the window has it. */
  const windows = (path: string): string => { initPlatform('win32'); return lineText([path]); };

  test('on Windows are in single quotes, plain ones too: Git Bash and PowerShell read them alike', () => {
    expect(windows('C:/Users/me/plain.txt')).toBe("'C:\\Users\\me\\plain.txt' ");
    expect(windows('C:/Users/me/My file $5 `x` (1) & more.txt')).toBe("'C:\\Users\\me\\My file $5 `x` (1) & more.txt' ");
    expect(windows('C:/Users/me/“so” it goes.txt')).toBe("'C:\\Users\\me\\“so” it goes.txt' ");
    expect(windows('//nas/team/list.txt')).toBe("'\\\\nas\\team\\list.txt' ");
  });

  test('one with such a quote in it is in double ones, which leave a slash as it is', () => {
    expect(windows("C:/Users/me/it's.txt")).toBe('"C:/Users/me/it\'s.txt" ');
    // PowerShell takes each of these for a straight one.
    for (const quote of '‘’‚‛') expect(windows(`C:/Users/me/it${quote}s.txt`)).toBe(`"C:/Users/me/it${quote}s.txt" `);
    expect(windows("//nas/team/it's.txt")).toBe('"//nas/team/it\'s.txt" ');
  });

  test('one that neither can have goes the way of Git Bash, which runs the line unless told otherwise', () => {
    for (const other of ['$5', '`x`', '“so”', '„so', '”']) {
      expect(windows(`C:/Users/me/it's ${other}.txt`)).toBe(`'C:\\Users\\me\\it'\\''s ${other}.txt' `);
      expect(windows(`C:/Users/me/it’s ${other}.txt`)).toBe(`'C:\\Users\\me\\it’s ${other}.txt' `);
    }
  });

  test('of many there are all, but one that would end the line', () => {
    initPlatform('win32');
    expect(lineText(['C:/a.txt', 'C:/b\nc.txt', "C:/it's.txt"])).toBe("'C:\\a.txt' \"C:/it's.txt\" ");
    expect(lineText(['C:/b\rc.txt'])).toBe('');
  });
});
