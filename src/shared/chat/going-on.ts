// "Run the cart tests", as Claude writes what a command is for, becomes "Running the cart tests" while it runs. Only where
// that is sure to read right: anything else stays as Claude wrote it. Pure.

/** A `+`: the last letter is doubled before -ing. */
const verbs = (words: string) => new Map(words.split(/\s+/).filter(Boolean).map((w) => [w.replace('+', ''), w.endsWith('+')]));
/** Something to do, wherever they are. */
const SURE = verbs(`add adjust align amend analyze append apply assert bring calculate check choose clarify clean collect compare compile compute configure confirm connect convert correct create decode decompress
  delete describe detect determine disable discard enable ensure enumerate evaluate examine expand explore extend extract fetch find follow gather generate get+ give grep+ identify implement include
  initialize insert inspect integrate investigate isolate keep kill learn lengthen let+ locate look loosen make measure migrate modify normalize obtain optimize organize parse perform prepare prevent prove provide push put+ raise
  read rebase reduce refactor register remove rename render reproduce resolve retrieve rewrite run+ say see serve settle sharpen shorten show simplify summarize teach tell throw tidy tighten translate try unpack unset+ unzip+ validate
  verify widen write`);
/** Names of things as well: "the last commit", "a turn's events", "the open files". */
const OTHERS = verbs(`accept adapt allow archive arrange ask attach begin+ benchmark bisect block boot break browse build bump bundle cancel capture change clear clone close combine commit+ complete copy count
  cover crawl cut+ debug+ deploy diff document download draft draw drop+ dump edit exercise export feed filter finish fix fold force format+ forward free go grab+ group guard hand handle hide hold import index install join land launch leave lift line lint list load
  log+ lower map+ mark match merge mock monitor mount move name note open order outline package pass patch pause pick pin+ pipe place plan+ plot+ plug+ point poke polish pop+ preview print probe process profile publish pull query quit+ record refresh
  release repair repeat replace report request reset+ restart restore resume revert review roll rotate sample save scan+ search seed select send set+ share shrink sign size skip+ sort split+ squash stage start stop+ store
  strip+ stub+ style submit+ substitute survey swap+ switch tag+ take test time touch trace trigger trim+ tune turn type typecheck undo update upgrade upload use view visit wait watch wipe wire wrap+ zip+`);
/** What is run goes by these names: "run typecheck and lint". */
const RUN = new Set(['benchmark', 'build', 'format', 'lint', 'test', 'typecheck']);

const BEFORE_NAMES = 'the|an?|its|it|this|that|these|those|them|their|our|my|your|each|every|all|any|both|what|which|how|whether|if|where|why|when|who';
const DETERMINER = new RegExp(`^\\s+(?:${BEFORE_NAMES})\\b`, 'i');
/** After one of these, what follows an "and" may well be part of it. */
const INSIDE = /\b(?:that|which|who|whose|where|when|while|whether|if|how|what|why|before|after|until|because|so|not|can|could|should|must|will|would|is|are|was|were|does|do|did|has|have|had)\b/i;
/** What isn't something to do, whatever comes after it. */
const LINKS = new RegExp(`^(?:${BEFORE_NAMES}|in|on|at|of|for|from|with|without|to|into|by|as|than|via|about|across|after|before|under|over|between|through|during|near|like|plus|or|not|only|also|even|just|again|now)$`);
/** The names some of them make: "test results", "commit messages"; and "list of", "copy of". */
const NAMED = /^(?:\w+ of|(?:build|commit|diff|export|format|import|lint|log|package|profile|query|release|report|request|review|style|test|trace|type) (?:output|results?|status|summary|logs?|errors?|messages?|files?|names?|times?|size|history|info|details))\b/i;
/** Other languages have some of these verbs too, as names: "Test del carrello". */
const ELSEWHERE = /\s(?:ai|al|alla|avec|che|com|con|da|dai|dal|dalla|dans|das|de|degli|dei|del|dell|della|delle|dello|den|der|des|di|dos|du|e|ed|een|ein|eine|el|em|en|et|für|gli|het|i|il|im|la|las|le|les|lo|los|mit|nel|nell|nella|os|para|por|pour|sul|sulla|sur|un|una|und|une|uno|van|von|y|zu)(?=[\s’']|$)/;
/** A word on its own, not part of a path or of a pair. */
const FIRST = /^[A-Z][a-z]*(?:-[a-z]+)*(?![\w-]|[./]\w)/, NEXT = /(, and |, then |,? and then |; | & |, | and | then )([a-z]+(?:-[a-z]+)*)(?![\w-]|[./]\w)/g;

interface Verb { word: string; going: string; sure: boolean }

/** The verb a word is, with what may stand before it: "rerun", "re-read", "type-check". */
function verbOf(word: string): Verb | null {
  const at = word.lastIndexOf('-') + 1, last = word.slice(at);
  if (at > 0 && !/^(?:re|type|double|cross|fast|dry|spell|smoke)-$/i.test(word.slice(0, at))) return null;
  for (const from of /^re/i.test(last) ? [0, 2] : [0]) {
    const base = last.slice(from), key = base.toLowerCase(), doubled = SURE.get(key) ?? OTHERS.get(key);
    if (doubled === undefined) continue;
    const stem = doubled ? base + base.at(-1)! : /[^eoy]e$/.test(base) ? base.slice(0, -1) : base;
    return { word: key, going: `${word.slice(0, at)}${last.slice(0, from)}${stem}ing`, sure: SURE.has(key) || at > 0 };
  }
  return null;
}

export function goingOn(title: string): string {
  const first = FIRST.exec(title)?.[0], verb = first === undefined ? null : verbOf(first);
  if (!verb || (!verb.sure && NAMED.test(title)) || ELSEWHERE.test(title)) return title;
  let out = verb.going, from = first!.length;
  for (const m of title.matchAll(NEXT)) {
    const [, joins, word] = m as unknown as [string, string, string], next = verbOf(word);
    const between = title.slice(from, m.index), after = m.index + m[0].length;
    if (!next) {
      if (!LINKS.test(word) && DETERMINER.test(title.slice(after))) return title;
      continue;
    }
    if (between.trim() !== '' && !/then|;/.test(joins)) {
      const sure = DETERMINER.test(title.slice(after)) || (next.word === 'typecheck' && verb.word !== 'run');
      if (!sure && verb.word === 'run' && RUN.has(next.word)) continue;
      // "Read and write times": a pair of names.
      if (!sure && (!next.sure || verbOf(/(?<![a-z-])[a-z-]+$/i.exec(between)?.[0] ?? ''))) return title;
      if (!joins.startsWith(',') && (INSIDE.test(between) || [...between.matchAll(/\bto ([a-z-]+)/gi)].some(([, w]) => verbOf(w!)))) return title;
    }
    out += title.slice(from, m.index) + joins + next.going;
    from = after;
  }
  return out + title.slice(from);
}
