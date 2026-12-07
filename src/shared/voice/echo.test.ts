import { describe, expect, test } from 'vitest';
import { onlyTheVoice, wordsOf } from './echo';

describe('wordsOf', () => {
  test('the words of a text, in lower case, without punctuation', () => {
    expect(wordsOf('Raccontami una storia breve, 56 frasi.')).toEqual(['raccontami', 'una', 'storia', 'breve', '56', 'frasi']);
    expect(wordsOf("Perché l'orologio?")).toEqual(['perché', "l'orologio"]);
  });

  test('an apostrophe is the same word straight or curly: the voice and the recognizer may write either', () => {
    expect(wordsOf('C\u2019era una volta')).toEqual(wordsOf("C'era una volta"));
    expect(wordsOf('l\u2018orologio d\u02BCaltri')).toEqual(["l'orologio", "d'altri"]);
  });

  test('punctuation and spaces alone have no words', () => {
    expect(wordsOf('.')).toEqual([]);
    expect(wordsOf(' … ?! ')).toEqual([]);
    expect(wordsOf('')).toEqual([]);
  });
});

describe('onlyTheVoice', () => {
  const said = ['La storia è pronta in chat.', "Si chiama L'orologio di Tobia."];

  test('words the voice just said, in any order and case, are its echo', () => {
    expect(onlyTheVoice('storia pronta', said)).toBe(true);
    expect(onlyTheVoice('Si chiama Tobia.', said)).toBe(true);
  });

  test('its echo written with the other apostrophe is still its echo', () => {
    expect(onlyTheVoice('C\u2019era una volta', ["C'era una volta, in un faro sul mare, un guardiano."])).toBe(true);
    expect(onlyTheVoice("C'era una volta", ['C\u2019era una volta un guardiano.'])).toBe(true);
    // Or with none: words in progress often come without it.
    expect(onlyTheVoice('Cera una volta', ["C'era una volta un guardiano."])).toBe(true);
  });

  test('takes the words already split', () => {
    expect(onlyTheVoice(['storia', 'pronta'], said)).toBe(true);
    expect(onlyTheVoice(['storia', 'aspetta'], said)).toBe(false);
    expect(onlyTheVoice([], said)).toBe(false);
  });

  test('one word the voice did not say makes it the person', () => {
    expect(onlyTheVoice('Aspetta, la storia', said)).toBe(false);
    expect(onlyTheVoice('WhatsApp.', said)).toBe(false);
  });

  test('no words is no echo, and nothing said echoes nothing', () => {
    expect(onlyTheVoice('.', said)).toBe(false);
    expect(onlyTheVoice('storia', [])).toBe(false);
  });
});
