#!/usr/bin/perl
# Fake claude for tests: sends events through the real bridges, as Claude Code would with --settings.
# It is in Perl because a process that is not a shell must show up in the foreground.
use strict; use warnings;
use POSIX ();
$| = 1;
my $home = $ENV{ATELIER_HOME};
my $hook = "$home/bin/atelier-hook";
my $status = "$home/bin/atelier-statusline";
# Like Claude Code, a resumed conversation keeps its session id; ATELIER_FAKE_SESSION_ID sets one for a new session.
my $resume = ''; for my $i (0..$#ARGV) { $resume = $ARGV[$i+1] if $ARGV[$i] eq '--resume' && defined $ARGV[$i+1]; }
# ATELIER_FAKE_UUID_SESSIONS (opt-in): each new session gets its own UUID from its pid, so several can be resumed.
my $sid = $resume || $ENV{ATELIER_FAKE_SESSION_ID} || ($ENV{ATELIER_FAKE_UUID_SESSIONS} ? sprintf('00000000-0000-4000-8000-%012d', $$) : "fake-$$");
# Reset in 2 hours (5h window) and in 3 days (7d): the meter shows the time left for both.
my $r5 = time() + 2 * 3600 + 120; my $r7 = time() + 3 * 86400 + 4 * 3600 + 120;
# ATELIER_FAKE_5H="<pct>:<seconds to reset>" sets the 5h window (spec usage per config dir: one account per config dir).
my $p5 = 42; ($p5, $r5) = ($1, time() + $2) if ($ENV{ATELIER_FAKE_5H} // '') =~ /^(\d+):(\d+)$/;
# Like Claude Code: the transcript lives under the config dir ($CLAUDE_CONFIG_DIR, else ~/.claude); only the path is sent.
# The default is the tests' fake home (ATELIER_TEST_CLAUDE_HOME), as the app sees it: the default Claude account.
my $tp = ($ENV{CLAUDE_CONFIG_DIR} || ($ENV{ATELIER_TEST_CLAUDE_HOME} || $ENV{HOME}) . '/.claude') . '/projects/' . (Cwd::getcwd() =~ s{[^A-Za-z0-9]}{-}gr) . "/$sid.jsonl";
$tp =~ s/(["\\])/\\$1/g;
sub pipe_to { my ($cmd, $s) = @_; open(my $h, '|-', $cmd) or die; print $h $s; close $h; }
# The session's custom title (JSON-escaped), as Claude Code keeps it: from -n/--name, a /rename ("ev:rename:<name>")
# or a hook's reply (hookSpecificOutput.sessionTitle, session name sync); and its AI title ("ev:ai:<title>").
my $title = ''; for my $i (0..$#ARGV) { $title = $ARGV[$i+1] if $ARGV[$i] eq '-n'; $title = $1 if $ARGV[$i] =~ /^--name=(.*)$/s; }
$title =~ s/(["\\])/\\$1/g;
my $ai = '';
# Like Claude Code: the hook's output is read, and a sessionTitle in it renames the session.
use IPC::Open2 ();
sub send_hook {
  my $pid = IPC::Open2::open2(my $out, my $in, $hook);
  print $in $_[0]; close $in;
  my $reply = do { local $/; <$out> } // '';
  close $out; waitpid($pid, 0);
  $title = $1 if $reply =~ /"sessionTitle":"((?:[^"\\]|\\.)*)"/;
  return $reply;
}
# The status line's session_name: the custom title, else the AI title.
sub send_status {
  my $name = length $title ? $title : $ai;
  my $sn = length $name ? qq("session_name":"$name",) : '';
  pipe_to("$status >/dev/null", qq({"session_id":"$sid","transcript_path":"$tp",$sn$_[0]}));
}
sub title_field { return length $title ? qq(,"session_title":"$title") : ''; }
# ATELIER_FAKE_NO_PLUGINS (a path, opt-in): while that file exists, an organization's settings refuse the plugins a
# session brings: Claude Code says so and ends, before anything else.
if ($ENV{ATELIER_FAKE_NO_PLUGINS} && -e $ENV{ATELIER_FAKE_NO_PLUGINS} && grep { $_ eq '--plugin-dir' } @ARGV) {
  print STDERR "Error: --plugin-dir is disabled by your organization's managed settings (disableSideloadFlags)\n"; exit 1;
}
# ATELIER_FAKE_NO_RESUME (a path, opt-in): while that file exists, a conversation asked for is not found, as Claude Code
# says it: it ends there.
if ($resume && $ENV{ATELIER_FAKE_NO_RESUME} && -e $ENV{ATELIER_FAKE_NO_RESUME}) { print "No conversation found with session ID: $resume\n"; exit 1; }
# ATELIER_FAKE_START_DELAY (seconds): Claude takes this long to start, before its SessionStart (the "starting" session).
# ATELIER_FAKE_START_GATE (a path, opt-in): Claude starts once the test creates that file, which it then removes (the
# next session waits for it again); never more than a minute.
print "FAKE-CLAUDE starting\n" if $ENV{ATELIER_FAKE_START_DELAY} || $ENV{ATELIER_FAKE_START_GATE};
select(undef, undef, undef, $ENV{ATELIER_FAKE_START_DELAY}) if $ENV{ATELIER_FAKE_START_DELAY};
if (my $gate = $ENV{ATELIER_FAKE_START_GATE}) { my $until = time() + 60; select(undef, undef, undef, 0.05) until -e $gate || time() > $until; unlink $gate; }
# ATELIER_FAKE_TRUST (opt-in): whether its folder is trusted is asked before there is a session, as Claude Code asks it.
# The arrows move the cursor from No to Yes; Enter takes what it is on, and Esc is No, which ends it.
if ($ENV{ATELIER_FAKE_TRUST}) {
  my ($yes, $drawn, $t) = (0, 0, POSIX::Termios->new);
  $t->getattr(0); my $was = $t->getlflag;
  $t->setlflag($was & ~(POSIX::ECHO() | POSIX::ICANON())); $t->setcc(POSIX::VMIN(), 1); $t->setcc(POSIX::VTIME(), 0); $t->setattr(0, POSIX::TCSANOW());
  while (1) {
    my @rows = ('', "\xE2\x94\x80" x columns(), ' Trust this folder?', '', ' ' . Cwd::getcwd(), '', ' Files here can run code without asking.', '',
      map({ ($yes == $_ ? " \xE2\x9D\xAF " : '   ') . ('No, exit', 'Yes, I trust this folder')[$_] } 0, 1), '', " enter to confirm \xC2\xB7 esc to cancel");
    print(($drawn ? "\e[${drawn}F\e[J" : ''), map { "$_\n" } @rows);
    $drawn = @rows;
    last unless sysread(STDIN, my $keys, 16);
    if ($keys =~ /^\e\[[AB]$/) { $yes = $keys =~ /B/ ? 1 : 0; next; }
    $yes = 0 if $keys eq "\e";
    last if $keys =~ /^[\r\n\e]/;
  }
  print "\e[${drawn}F\e[J";
  $t->setlflag($was); $t->setattr(0, POSIX::TCSANOW());
  exit 1 unless $yes;
}
send_hook(qq({"hook_event_name":"SessionStart","session_id":"$sid","transcript_path":"$tp","source":"@{[$resume ? 'resume' : 'startup']}"@{[title_field()]}}));
# ATELIER_FAKE_CONVERSATION (opt-in, with ATELIER_FAKE_UUID_SESSIONS: a transcript is found by a UUID session id): a
# conversation written to the session's transcript as Claude Code writes one. Its first turn runs the tests (the prompt,
# a reply, the Bash call and its result) and asks no permission, unless ATELIER_FAKE_PERMISSION_KEYS: then its dialog
# comes between the call and its result, the result only once allowed. Then Claude's prompt box, where each prompt typed
# or pasted is answered "You said: <prompt>" (see the prompt box below).
my $conversation = $ENV{ATELIER_FAKE_CONVERSATION};
# ATELIER_FAKE_QUIET_RESUME (opt-in): a conversation resumed is at its prompt box, as Claude Code's is: nothing is said in
# it before someone writes, and that goes on from its last line.
my $quiet = $conversation && $resume && $ENV{ATELIER_FAKE_QUIET_RESUME};
# The conversation's transcript lines, each one's parent the line before it, as Claude Code chains them.
my ($parent, $written) = ('null', 0);
sub transcript {
  my ($type, $message, $extra) = @_;
  my $uuid = sprintf('%08x-0000-4000-8000-%012d', ++$written, $$);
  append_file(session_file(), qq({"parentUuid":$parent,"isSidechain":false,"type":"$type","message":$message,"uuid":"$uuid","timestamp":") . stamp() . '","cwd":"' . js(Cwd::getcwd()) . qq(","sessionId":"$sid"@{[$extra // '']}}\n));
  $parent = qq("$uuid");
}
sub prompt_line { transcript('user', '{"role":"user","content":"' . js($_[0]) . '"}'); }
sub reply_line { transcript('assistant', '{"role":"assistant","content":[{"type":"text","text":"' . js($_[0]) . '"}]}'); }
my $tests = "toolu_tests_$$";
# A rule as Claude Code draws one above its dialogs and around its prompt box (U+2500 as UTF-8 bytes).
my $rule = "\xE2\x94\x80" x 40;
if ($quiet) {
  if (open(my $h, '<', session_file())) { while (<$h>) { $parent = qq("$1") if /"uuid":"([^"]+)"/; } close $h; }
} elsif ($conversation) {
  send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":"Run the tests"@{[title_field()]}}));
  prompt_line('Run the tests');
  reply_line('Running the test suite.');
  transcript('assistant', qq({"role":"assistant","content":[{"type":"tool_use","id":"$tests","name":"Bash","input":{"command":"npm test","description":"Run the tests"}}]}));
  send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}}));
} else {
  send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":"x"@{[title_field()]}}));
  send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"Edit","tool_input":{"file_path":"/p/SpeakerPanel.tsx"}}));
}
send_status(qq("model":{"id":"claude-opus-5-5","display_name":"Opus 5.5"},"cost":{"total_cost_usd":4.126,"total_lines_added":120,"total_lines_removed":30},"context_window":{"used_percentage":58},"rate_limits":{"five_hour":{"used_percentage":$p5,"resets_at":$r5},"seven_day":{"used_percentage":18,"resets_at":$r7}}));
send_hook(qq({"hook_event_name":"PermissionRequest","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}})) if !$conversation || $ENV{ATELIER_FAKE_PERMISSION_KEYS};
use Cwd ();
# The arguments of a resume (or of every start with ATELIER_FAKE_PRINT_ARGS), without Atelier's --settings (a temporary path).
my @shown; for (my $i = 0; $i <= $#ARGV; $i++) { if ($ARGV[$i] eq '--settings') { $i++; next; } push @shown, $ARGV[$i]; }
print "FAKE-CLAUDE args=@shown\n" if $resume || $ENV{ATELIER_FAKE_PRINT_ARGS};
print "FAKE-CLAUDE cwd=" . Cwd::getcwd() . "\n";
my ($line, $denied) = ('', 0);
if (my $mode = $ENV{ATELIER_FAKE_PERMISSION_KEYS}) {
  # ATELIER_FAKE_PERMISSION_KEYS (opt-in): the permission waits as Claude Code's dialog does, the request and its
  # options drawn as it draws them (below a rule) and chosen one key at a time (raw mode, nothing echoed): a digit
  # chooses that option, Esc declines. "no-first" lists No before Yes; "always-only" offers no plain Yes;
  # "other-request" shows another agent's request (asked first) than the one its hook reported; anything else is the
  # usual three options.
  my @options = $mode eq 'no-first' ? ('No', 'Yes')
    : $mode eq 'always-only' ? ("Yes, and don't ask again for this session", 'No, and tell Claude what to do differently (esc)')
    : ('Yes', "Yes, and don't ask again for npm test commands", 'No, and tell Claude what to do differently (esc)');
  my $shown = $mode eq 'other-request' ? 'rm -rf build' : 'npm test';
  print "$rule\nBash command\n\n  $shown\n  Run the requested command\n\nDo you want to proceed?\n";
  # The cursor mark (U+276F) and the hints' dot (U+00B7) as UTF-8 bytes, as the terminal gets them.
  for my $i (0..$#options) { printf "%s %d. %s\n", ($i == 0 ? "\xE2\x9D\xAF" : ' '), $i + 1, $options[$i]; }
  print "\nEsc to cancel \xC2\xB7 Tab to amend\n";
  my $t = POSIX::Termios->new; $t->getattr(0);
  my $saved = $t->getlflag;
  $t->setlflag($saved & ~(POSIX::ECHO() | POSIX::ICANON())); $t->setcc(POSIX::VMIN(), 1); $t->setcc(POSIX::VTIME(), 0); $t->setattr(0, POSIX::TCSANOW());
  while (1) {
    my $key = '';
    last unless sysread(STDIN, $key, 1);
    if ($key eq "\e") { print "FAKE-CLAUDE denied\n"; $denied = 1; last; }
    if ($key =~ /^[1-9]$/ && $key <= @options) {
      my $label = $options[$key - 1];
      if ($label eq 'Yes') { print "FAKE-CLAUDE allowed\n"; }
      elsif ($label =~ /^No/) { print "FAKE-CLAUDE denied\n"; $denied = 1; }
      else { print "FAKE-CLAUDE allowed always\n"; }
      last;
    }
    printf "FAKE-CLAUDE key=%02x\n", ord $key;
  }
  $t->setlflag($saved); $t->setattr(0, POSIX::TCSANOW());
} elsif (!$conversation) {
  print "FAKE-CLAUDE waiting; press enter\n";
  $line = <STDIN>;
  $line = '' unless defined $line; chomp $line; $line =~ s/\r$//;
  print "FAKE-CLAUDE got=$line\n" if length $line;
}
# Declined: no tool runs and no Stop comes; Claude Code's idle notice brings the session back to its prompt.
if ($denied) { send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"idle_prompt","message":"Claude is waiting for your input"})); }
elsif (!$quiet) {
  # The conversation's tests ran: their result in its transcript.
  transcript('user', qq({"role":"user","content":[{"tool_use_id":"$tests","type":"tool_result","content":"12 passed","is_error":false}]}), ',"toolUseResult":{"stdout":"12 passed","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":false}') if $conversation;
  send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}}));
}
# "hold": keeps working until the next line; "fail": the turn stops on an error (StopFailure).
if ($line eq 'hold') { print "FAKE-CLAUDE working; press enter\n"; my $more = <STDIN>; }
if ($denied || $quiet) {
} elsif ($line eq 'fail') {
  send_hook(qq({"hook_event_name":"StopFailure","session_id":"$sid","error":"rate_limit"}));
  print "FAKE-CLAUDE failed\n";
} else {
  send_hook(qq({"hook_event_name":"Stop","session_id":"$sid"}));
  print "FAKE-CLAUDE done\n";
}
# Then, for 30 seconds after the last line, every line typed into its prompt is printed back (e.g. a slash command
# sent by Atelier). Lines "ev:<what>" send the v2.0 hook events through the same bridge; so does "ESC ] ev:<what> BEL"
# and a line feed, which nothing that looks for a person's typing takes for that (tests/support/fake-event.ts).
my @listeners;
# Background work: the live background shells (id → command, description) in start order, the
# scheduled wake-ups of the next snapshot, and the dev servers started by "serve" (process group leaders).
use POSIX ();
my (%bg, @bg_order, @servers);
my $crons = '[]';
# Text inside a JSON string: quotes and backslashes escaped, control characters (a pasted prompt's line breaks) as \uXXXX.
sub js { my ($s) = @_; $s =~ s/(["\\])/\\$1/g; $s =~ s/([\x00-\x1f])/sprintf('\\u%04x', ord $1)/ge; return $s; }
sub bg_list {
  my @ids = @_ ? @_ : @bg_order;
  return join(',', map { my $b = $bg{$_}; my $d = js($b->{description} // $b->{command}); my $c = js($b->{command});
    qq({"id":"$_","type":"shell","status":"running","description":"$d","command":"$c"}) } grep { exists $bg{$_} } @ids);
}
sub bg_add {
  my ($id, $cmd, $desc, $agent) = @_;
  push @bg_order, $id unless grep { $_ eq $id } @bg_order;
  $bg{$id} = { command => $cmd, description => $desc };
  my $who = $agent ? qq("agent_id":"$agent","agent_type":"Explore",) : '';
  my $d = defined $desc ? '"description":"' . js($desc) . '",' : '';
  send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid",$who"tool_name":"Bash","tool_input":{"command":") . js($cmd) . qq(",$d"run_in_background":true},"tool_response":{"stdout":"","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":false,"backgroundTaskId":"$id"}}));
}
# The files Claude Code writes for background work, under the test roots: a task's
# output in ATELIER_TEST_CLAUDE_TMP, a subagent's transcript in ATELIER_TEST_CLAUDE_PROJECTS, both keyed by the
# encoded cwd and the session id. (The fake playing Claude Code writes them, never Atelier.)
use File::Path ();
sub enc_cwd { my $c = Cwd::getcwd(); $c =~ s/[^A-Za-z0-9]/-/g; return $c; }
sub task_file { my $d = "$ENV{ATELIER_TEST_CLAUDE_TMP}/" . enc_cwd() . "/$sid/tasks"; File::Path::make_path($d); return "$d/$_[0].output"; }
sub agent_file { my $d = "$ENV{ATELIER_TEST_CLAUDE_PROJECTS}/" . enc_cwd() . "/$sid/subagents"; File::Path::make_path($d); return "$d/agent-$_[0].jsonl"; }
sub session_file { my $d = "$ENV{ATELIER_TEST_CLAUDE_PROJECTS}/" . enc_cwd(); File::Path::make_path($d); return "$d/$sid.jsonl"; }
sub append_file { my ($p, $s) = @_; open(my $h, '>>', $p) or die "$p: $!"; print $h $s; close $h; }
# A transcript line's timestamp: now (UTC), as Claude Code writes them while the agent works.
sub stamp { return POSIX::strftime('%Y-%m-%dT%H:%M:%S.000Z', gmtime()); }
END { kill 'TERM', map { -$_ } @servers if @servers; }
$SIG{HUP} = $SIG{TERM} = sub { exit 0 };
# ATELIER_FAKE_WORKING_HINT (opt-in): between "ev:work" and "ev:stop" the box's footer reads "esc to interrupt", as Claude
# Code's does while it runs a turn with nothing typed in the prompt (text in the box takes the hint away).
my $working_hint = 0;
sub ev {
  my ($what) = @_;
  if ($what eq 'question') { send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"AskUserQuestion","tool_input":{"questions":[]}})); }
  elsif ($what eq 'permission') { send_hook(qq({"hook_event_name":"PermissionRequest","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}})); }
  elsif ($what eq 'answered') { send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}})); }
  elsif ($what eq 'compact') { send_hook(qq({"hook_event_name":"PreCompact","session_id":"$sid","trigger":"manual","custom_instructions":""})); }
  elsif ($what eq 'compacted') { send_hook(qq({"hook_event_name":"PostCompact","session_id":"$sid","trigger":"manual","compact_summary":"s"})); }
  elsif ($what =~ /^agents:(\d+)$/) { send_hook(qq({"hook_event_name":"SubagentStart","session_id":"$sid","agent_id":"a$_","agent_type":"Explore"})) for 1..$1; }
  elsif ($what eq 'agent-tool') { send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","agent_id":"a1","agent_type":"Explore","tool_name":"Read","tool_input":{"file_path":"/tmp/x.ts"}})); }
  elsif ($what eq 'agent-done') { send_hook(qq({"hook_event_name":"SubagentStop","session_id":"$sid","agent_id":"a1","agent_type":"Explore"})); }
  elsif ($what =~ /^mode:(\w+)$/) { send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"fake_mode","message":"m","permission_mode":"$1"})); }
  elsif ($what eq 'idle') { send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"idle_prompt","message":"Claude is waiting for your input"})); }
  elsif ($what =~ /^fail:(\w+)$/) { send_hook(qq({"hook_event_name":"StopFailure","session_id":"$sid","error":"$1"})); }
  # "limit": the turn stopped by a usage limit, with Claude Code's words;
  # "notify:<type>": a Notification of that type (quota_auto_resume_fired, …, or one Atelier doesn't know yet).
  elsif ($what eq 'limit') { send_hook(qq({"hook_event_name":"StopFailure","session_id":"$sid","error":"rate_limit","last_assistant_message":"You've hit your session limit · resets 3:45pm"})); }
  elsif ($what =~ /^notify:(\w+)$/) { send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"$1","message":"Claude Code says so"})); }
  # "edit:<path>": a file it changed.
  elsif ($what =~ /^edit:(.+)$/) { send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Edit","tool_input":{"file_path":") . js($1) . qq(","old_string":"a","new_string":"b"}})); }
  # "interrupt": Esc on a turn (Claude Code 2.1.335 on); "blocked:<cmd>": auto mode refusing that command; "effort:<level>":
  # the status line with it.
  elsif ($what eq 'interrupt') { send_hook(qq({"hook_event_name":"Interrupt","session_id":"$sid","prompt_id":"p1","source":"user","reason":"esc"})); }
  elsif ($what =~ /^blocked:(.+)$/) { send_hook(qq({"hook_event_name":"PermissionDenied","session_id":"$sid","tool_name":"Bash","tool_input":{"command":") . js($1) . qq("},"reason":"not asked for"})); }
  elsif ($what =~ /^effort:(\w+)$/) { send_status(qq("model":{"display_name":"Opus 5.6"},"effort":{"level":"$1"},"context_window":{"used_percentage":42})); }
  # "held": a permission asked while a message sits in the prompt, as Claude Code 2.1.358 draws it: no option has the
  # cursor, the keys go to the message; "free": the same request once the message is gone.
  elsif ($what eq 'held' || $what eq 'free') {
    my $dashed = "\xE2\x95\x8C" x 40;
    my @opts = ('Yes', "Yes, and don't ask again for: npm test *", 'No');
    my $mark = $what eq 'free' ? "\xE2\x9D\xAF" : ' ';
    print "\e[2J\e[H", join("\n", $rule, ' Bash command', ' Run the tests', $dashed, ' npm test', $dashed, ' Do you want to proceed?',
      map { sprintf ' %s %d. %s', ($_ ? ' ' : $mark), $_ + 1, $opts[$_] } 0..$#opts), "\n";
    print $what eq 'free' ? " Esc to cancel \xC2\xB7 Tab to amend\n"
      : "  Send or clear your message to answer \xC2\xB7 ctrl+s to stash\n$rule\n\xE2\x9D\xAF and then fix\n$rule\n";
    send_hook(qq({"hook_event_name":"PermissionRequest","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"npm test"}})) if $what eq 'held';
  }
  elsif ($what eq 'stop') { $working_hint = 0; send_hook(qq({"hook_event_name":"Stop","session_id":"$sid"})); }
  # Remote Control on ("rc:<session_…>") or off ("rc-off"): like Claude Code, the id is in every later hook's
  # environment (CLAUDE_CODE_BRIDGE_SESSION_ID) until it ends; the next hook tells Atelier.
  elsif ($what =~ /^rc:(\w+)$/) { $ENV{CLAUDE_CODE_BRIDGE_SESSION_ID} = $1; }
  elsif ($what eq 'rc-off') { delete $ENV{CLAUDE_CODE_BRIDGE_SESSION_ID}; }
  # "session-end": Claude Code's SessionEnd (the terminal has no session any more; this fake keeps reading events).
  elsif ($what eq 'session-end') { send_hook(qq({"hook_event_name":"SessionEnd","session_id":"$sid","reason":"other"})); }
  elsif ($what eq 'work') { $working_hint = 1 if $ENV{ATELIER_FAKE_WORKING_HINT}; send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":"<task-notification>"})); }
  # Session name sync: "prompt" a message from the user (its hook may hand a name back; the status line then shows the
  # session's name), "rename:<name>" a /rename typed in Claude, "ai:<title>" Claude's AI title arriving.
  elsif ($what eq 'prompt') { send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":"go on") . title_field() . '}'); send_status('"context_window":{"used_percentage":60}'); }
  elsif ($what =~ /^rename:(.+)$/) { $title = js($1); send_status('"context_window":{"used_percentage":60}'); }
  elsif ($what =~ /^ai:(.+)$/) { $ai = js($1); send_status('"context_window":{"used_percentage":60}'); }
  # "line:<text>": a line on its screen, as Claude Code writes one while it waits for the API to try again.
  elsif ($what =~ /^line:(.+)$/) { print "$1\n"; }
  # "ctx:<n>": the status line reports that much context used.
  elsif ($what =~ /^ctx:(\d+)$/) { send_status(qq("context_window":{"used_percentage":$1})); }
  # Background work: "shell:<id>" a background Bash started (its command runs nowhere, so it stays
  # unmatched and counts until the cap); "cron" a Stop carrying one scheduled wake-up at 12:30 every day.
  elsif ($what =~ /^shell:(\w+)$/) { send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"sleep 600 # $1","description":"Running e2e suite $1","run_in_background":true},"tool_response":{"backgroundTaskId":"$1"}})); }
  elsif ($what eq 'cron') {
    $crons = '[{"id":"c1","schedule":"30 12 * * *","recurring":true,"prompt":"check the deploy"}]';
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","session_crons":$crons}));
  }
  # Background work as Claude Code reports it (tests/fixtures/hooks/background-*.jsonl). The fake keeps the session's
  # live background shells, so each snapshot lists what a real one would.
  # "bg-shell:<id>[@<agent>]:<cmd>": a background Bash started (by that subagent), PostToolUse with backgroundTaskId.
  elsif ($what =~ /^bg-shell:(\w+)(?:@(\w+))?:(.+)$/) { bg_add($1, $3, undef, $2); }
  # "bg-substop[:<agent>]": the subagent (a1) finished responding: SubagentStop listing the session's shells and itself.
  elsif ($what =~ /^bg-substop(?::(\w+))?$/) {
    my $agent = $1 // 'a1';
    my $tasks = join(',', grep { length } bg_list(), qq({"id":"$agent","type":"subagent","status":"running","description":"Run the test suite","agent_type":"Explore"}));
    send_hook(qq({"hook_event_name":"SubagentStop","session_id":"$sid","agent_id":"$agent","agent_type":"Explore","background_tasks":[$tasks],"session_crons":$crons}));
  }
  # "bg-stop": the main agent's Stop with the session's live shells (the subagents are not listed, as observed);
  # "bg-stop:<id,id>" lists only those.
  elsif ($what =~ /^bg-stop(?::([\w,]*))?$/) {
    my $tasks = bg_list(defined $1 ? (split /,/, $1) : ());
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","background_tasks":[$tasks],"session_crons":$crons}));
  }
  # "bg-watch:<id>:<description>": the main agent's Stop listing a monitor without a command, as Claude Code reports the
  # ones it watches itself (an artifact's live updates, an MCP watch): no output file is ever written for it.
  elsif ($what =~ /^bg-watch:(\w+):(.+)$/) {
    my $mon = qq({"id":"$1","type":"monitor","status":"running","description":") . js($2) . qq("});
    my $tasks = join(',', grep { length } bg_list(), $mon);
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","background_tasks":[$tasks],"session_crons":$crons}));
  }
  # "bg-notify:<id>": a background task reports back to the main agent (a new turn), and is over.
  elsif ($what =~ /^bg-notify:(\w+)$/) {
    delete $bg{$1};
    send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":"<task-notification>\\n<task-id>$1</task-id>\\n<status>completed</status>\\n</task-notification>"}));
  }
  # "bg-done:<id>": a background shell ends by itself: no hook fires (its agent is woken instead).
  elsif ($what =~ /^bg-done:(\w+)$/) { delete $bg{$1}; }
  # "cron:<5 fields>": a Stop carrying one scheduled wake-up with that schedule.
  elsif ($what =~ /^cron:([\d*\/,\- ]+)$/) {
    $crons = qq([{"id":"c2","schedule":"$1","recurring":true,"prompt":"check the deploy"}]);
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","session_crons":$crons}));
  }
  # A self-paced /loop as Claude Code 2.1.302 runs one (tests/fixtures/hooks/loop-wakeup.jsonl and
  # tests/fixtures/transcripts/loop-wakeup.jsonl): "loop:<seconds>:<id>" writes a ScheduleWakeup and its result to the
  # session's transcript (scheduled on the minute, as observed), then a Stop whose session_crons holds the wake-up as a
  # dateless one-shot with a new id; "loop-stop" writes ScheduleWakeup {stop: true} and a Stop without crons.
  elsif ($what =~ /^loop:(\d+):(\w+)$/) {
    my ($delay, $id) = ($1, $2);
    my $at = int((time() + $delay) / 60) * 60;
    my @l = localtime($at);
    my $prompt = '/loop check the preview deploy';
    append_file(session_file(), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","content":[{"type":"tool_use","id":"tw-$id","name":"ScheduleWakeup","input":{"delaySeconds":$delay,"reason":"The preview build takes a few minutes; nothing pushes its status to me.","prompt":"$prompt"}}]}}\n));
    append_file(session_file(), qq({"type":"user","timestamp":") . stamp() . qq(","message":{"role":"user","content":[{"tool_use_id":"tw-$id","type":"tool_result","content":"Next wakeup scheduled"}]},"toolUseResult":{"scheduledFor":) . ($at * 1000) . qq(,"clampedDelaySeconds":$delay,"wasClamped":false}}\n));
    $crons = qq([{"id":"$id","schedule":"$l[1] $l[2] * * *","recurring":false,"prompt":"$prompt"}]);
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","session_crons":$crons}));
  }
  # An Artifact published as Claude Code 2.1.325 does it (tests/fixtures/transcripts/artifact-publish.jsonl): the tool
  # call's PreToolUse, its call and result lines in the session's transcript (Claude Code's structured toolUseResult
  # carries the page's url and title), then its PostToolUse. "artifact:<id>:<title>" publishes the page
  # https://claude.ai/artifact/e2eArtifact<id>; "artifact-delete:<id>" deletes it.
  elsif ($what =~ /^artifact(-delete)?:(\w+)(?::(.+))?$/) {
    my ($delete, $id, $name) = ($1, $2, js($3 // ''));
    my $url = "https://claude.ai/artifact/e2eArtifact$id";
    my $use = 'ta-' . ($delete ? 'del-' : '') . $id . '-' . time();
    my $input = $delete ? qq({"action":"delete","url":"$url"}) : qq({"action":"publish","title":"$name"});
    my $out = $delete ? '{"deleted":true}' : qq({"url":"$url","title":"$name","owned":true,"version":"1"});
    send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"Artifact","tool_use_id":"$use","tool_input":$input}));
    append_file(session_file(), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","content":[{"type":"tool_use","id":"$use","name":"Artifact","input":$input}]}}\n));
    append_file(session_file(), qq({"type":"user","timestamp":") . stamp() . qq(","message":{"role":"user","content":[{"tool_use_id":"$use","type":"tool_result","content":"ok"}]},"toolUseResult":$out}\n));
    send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Artifact","tool_use_id":"$use","tool_input":$input,"tool_response":$out}));
  }
  elsif ($what eq 'loop-stop') {
    append_file(session_file(), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","content":[{"type":"tool_use","id":"tw-stop","name":"ScheduleWakeup","input":{"stop":true}}]}}\n));
    $crons = '[]';
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid","session_crons":$crons}));
  }
  # "serve:<port>": a dev server started in the background, the way Claude Code runs one: a direct child of claude,
  # `/bin/zsh -c "… && eval '<command>' < /dev/null && …"`, whose own child listens on <port>; then its PostToolUse.
  # The server lives 2 minutes at most, in its own process group, killed when this fake exits. (Its socket is kept in
  # @s: an unreferenced one would close at once.)
  elsif ($what =~ /^serve:(\d+)$/) {
    my $cmd = qq(perl -MIO::Socket::INET -e "\@s = IO::Socket::INET->new(LocalAddr=>q{127.0.0.1},LocalPort=>$1,Listen=>5,ReuseAddr=>1) or die; sleep 120");
    (my $quoted = $cmd) =~ s/'/'\\''/g;
    my $pid = fork();
    die "fork: $!" unless defined $pid;
    if ($pid == 0) { no warnings 'exec'; setpgrp(0, 0); exec('/bin/zsh', '-c', "source /dev/null && eval '$quoted' < /dev/null && pwd -P >| /dev/null"); POSIX::_exit(1); }
    push @servers, $pid;
    print "FAKE-CLAUDE serve-pid=$pid\n";
    bg_add("srv$1", $cmd, "Dev server on $1", undef);
  }
  # Background inspector: "bg-cwd" reports the cwd (Claude Code's folders are keyed by
  # it); "bg-out:<id>:<text>" appends a line to that task's output file and "bg-exit:<id>:<code>" its trailer;
  # "bg-agent:<id>" starts a subagent with a transcript (its task and one Read), "bg-agent-step:<id>:<text>" appends a
  # Grep for <text>, "bg-agent-bash:<agent>:<id>:<cmd>" the subagent's background Bash <id> (transcript and hook).
  elsif ($what eq 'bg-cwd') { send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"fake_cwd","message":"m","cwd":") . js(Cwd::getcwd()) . '"}'); }
  elsif ($what =~ /^bg-out:(\w+):(.*)$/) { append_file(task_file($1), "$2\n"); }
  elsif ($what =~ /^bg-exit:(\w+):(\d+)$/) { append_file(task_file($1), "\n[exited with code $2]\n"); }
  elsif ($what =~ /^bg-agent:(\w+)$/) {
    send_hook(qq({"hook_event_name":"SubagentStart","session_id":"$sid","agent_id":"$1","agent_type":"Explore"}));
    append_file(agent_file($1), qq({"type":"user","timestamp":") . stamp() . qq(","message":{"role":"user","content":"Map the refresh flow"}}\n));
    append_file(agent_file($1), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","model":"claude-haiku-5-5","content":[{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"src/auth/session.ts"}}]}}\n));
  }
  # "bg-agent-long:<id>": like bg-agent, but its task is a long multi-line prompt ending with "LAST LINE: done".
  elsif ($what =~ /^bg-agent-long:(\w+)$/) {
    send_hook(qq({"hook_event_name":"SubagentStart","session_id":"$sid","agent_id":"$1","agent_type":"Explore"}));
    my $task = join('\n', (map { "$_. Check the refresh path in module $_ and report every caller you find, with file and line" } 1..14), 'LAST LINE: done');
    append_file(agent_file($1), qq({"type":"user","timestamp":") . stamp() . qq(","message":{"role":"user","content":"$task"}}\n));
  }
  elsif ($what =~ /^bg-agent-step:(\w+):(.+)$/) {
    append_file(agent_file($1), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Grep","input":{"pattern":") . js($2) . qq("}}]}}\n));
  }
  elsif ($what =~ /^bg-agent-bash:(\w+):(\w+):(.+)$/) {
    my ($agent, $id, $cmd) = ($1, $2, $3);
    append_file(agent_file($agent), qq({"type":"assistant","timestamp":") . stamp() . qq(","message":{"role":"assistant","content":[{"type":"tool_use","id":"t-$id","name":"Bash","input":{"command":") . js($cmd) . qq(","run_in_background":true}}]}}\n));
    append_file(agent_file($agent), qq({"type":"user","timestamp":") . stamp() . qq(","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t-$id","content":"Command running in background with ID: $id"}]},"toolUseResult":{"stdout":"","stderr":"","interrupted":false,"backgroundTaskId":"$id"}}\n));
    bg_add($id, $cmd, undef, $agent);
  }
  # "listen-ephemeral": this process listens on a random ephemeral port (49152–65535), as a test run's would.
  elsif ($what eq 'listen-ephemeral') {
    require IO::Socket::INET;
    for (1..50) {
      my $s = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 49152 + int(rand(16384)), Listen => 5, ReuseAddr => 0, Proto => 'tcp');
      if ($s) { push @listeners, $s; last; }
    }
  }
  # "listen:<n>": this process listens on n random non-ephemeral ports (a dev server's), shown as port chips.
  elsif ($what =~ /^listen:(\d+)$/) {
    require IO::Socket::INET;
    for (1..$1) {
      for (1..50) {
        my $s = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 20000 + int(rand(25000)), Listen => 5, ReuseAddr => 0, Proto => 'tcp');
        if ($s) { push @listeners, $s; last; }
      }
    }
  }
}
# ATELIER_FAKE_LINGER (seconds, opt-in): how long it waits for the next line before it ends (30 by default); a test
# Atelier someone looks at keeps its sessions, their ports and their background work for that long.
my $linger = ($ENV{ATELIER_FAKE_LINGER} // '') =~ /^\d+$/ ? $ENV{ATELIER_FAKE_LINGER} : 30;
$SIG{ALRM} = sub { exit 0 }; alarm $linger;
# A line typed at Claude's prompt, printed back. "/exit", blanks after it or not: Claude Code quits (its SessionEnd, then
# the process ends and the shell is back); "/clear" in a conversation: the session ends and another begins, in a transcript
# of its own whose first prompt is that command ("ev:exit" and "ev:clear" too, where the test is its box: with the latter
# the next session comes a moment after); "ev:<what>": that event. True for any other line.
my $clears = 0;
sub typed_line {
  my ($next) = @_;
  print "FAKE-CLAUDE got=$next\n";
  if ($next =~ m{^(?:/|ev:)exit\s*$}) { send_hook(qq({"hook_event_name":"SessionEnd","session_id":"$sid","reason":"prompt_input_exit"})); print "FAKE-CLAUDE bye\n"; exit 0; }
  if ($next =~ m{^(?:/|ev:)clear\s*$} && $conversation) {
    send_hook(qq({"hook_event_name":"SessionEnd","session_id":"$sid","reason":"clear"}));
    select(undef, undef, undef, 0.5) if $next eq 'ev:clear';
    my $was = $sid;
    $sid = sprintf('00000000-0000-4000-8%03d-%012d', ++$clears, $$);
    $tp =~ s/\Q$was\E/$sid/;
    $parent = 'null';
    transcript('user', '{"role":"user","content":"' . js("<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>") . '"}');
    send_hook(qq({"hook_event_name":"SessionStart","session_id":"$sid","transcript_path":"$tp","source":"clear"}));
    return 0;
  }
  if ($next =~ /^ev:(.+)$/) { ev($1); return 0; }
  return 1;
}
# The conversation's prompt box, as Claude Code 2.1.332 draws it below its output: a rule, the prompt row ("❯ " and the
# text typed, each line of it a row of its own, or a dim suggestion while there is none), a rule, a status row, with
# the cursor at the end of the text. Keys are read as they come (raw mode, nothing echoed) and the box drawn again: a
# bracketed paste's text goes in whole, line breaks included, without its markers; other keys and the terminal's
# reports are ignored. Enter sends what the box holds, if anything: printed back, "ev:<what>" an event as above; a prompt
# gets a user line and the reply "You said: <prompt>" in the transcript, between its UserPromptSubmit and its Stop.
my ($typed, $box_rows, $tty, $tty_lflag) = ('', 0);
END { if ($tty) { $tty->setlflag($tty_lflag); $tty->setattr(0, POSIX::TCSANOW()); } }
sub columns { my $c = (split ' ', qx(stty size 2>/dev/null) // '')[1]; return $c && $c > 0 ? $c : 80; }
sub width { my ($s) = @_; utf8::decode($s); return length $s; }
sub draw_box {
  my $cols = columns();
  my $edge = "\xE2\x94\x80" x ($cols < 40 ? $cols : 40);
  my @lines = length $typed ? split(/\n/, $typed, -1) : ('');
  my $text = length $typed ? join("\n  ", @lines) : "\e[2mTry \"fix the tests\"\e[22m";
  my $footer = $working_hint && !length $typed ? 'esc to interrupt' : '? for shortcuts';
  print "$edge\n\xE2\x9D\xAF $text\n$edge\n\e[2m  $footer\e[22m";
  # Back to the end of the text: the rows its lines take at the terminal's width, the column its last one ends at.
  my $end = 0;
  $box_rows = 0;
  for my $l (@lines) { my $w = 2 + width($l); $box_rows += int(($w + $cols - 1) / $cols); $end = $w % $cols || $cols; }
  print "\e[2A\e[@{[$end + 1]}G";
}
# From the end of the text, up to the box's top rule, and everything from there on erased.
sub erase_box { print "\e[${box_rows}A\r\e[J"; }
sub send_typed {
  my $said = $typed;
  $typed = '';
  erase_box();
  if (typed_line($said)) {
    send_hook(qq({"hook_event_name":"UserPromptSubmit","session_id":"$sid","prompt":") . js($said) . qq("@{[title_field()]}}));
    prompt_line($said);
    reply_line("You said: $said");
    print "\xE2\x8F\xBA You said: $said\n";
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid"}));
  }
  draw_box();
}
# ATELIER_FAKE_SIZE_FILE (a path, opt-in): the terminal's size, a line "<cols>x<rows>" appended on entering the prompt
# box and again after every SIGWINCH (before the box SIGWINCH stays ignored: the start's dialog reads its key as without
# it). ATELIER_FAKE_ASK_FILE (a path, opt-in): once that file exists, Claude asks for a permission (see ask_build).
# ATELIER_FAKE_SWAP_FILE (a path, opt-in): once that file exists while the permission waits, it is answered on the
# computer and another request takes its place, drawn the same way (see ask_build). ATELIER_FAKE_ASK_WHAT: that request
# described as Claude Code describes a command, drawn as it draws one then (see ask_build). ATELIER_FAKE_PLAN_FILE (a
# path, opt-in): once that file exists, Claude asks to approve its plan (see ask_plan).
my ($size_file, $ask_file, $swap_file, $plan_file, $winched) = ($ENV{ATELIER_FAKE_SIZE_FILE}, $ENV{ATELIER_FAKE_ASK_FILE}, $ENV{ATELIER_FAKE_SWAP_FILE}, $ENV{ATELIER_FAKE_PLAN_FILE}, 0);
# ATELIER_FAKE_DRAW_FILE (a path, opt-in): once that file exists, what it holds is written to the terminal just as it is.
# "%t" in it, and in ATELIER_FAKE_SIZE_FILE, is the terminal's id: each session has its own.
my $draw_file = $ENV{ATELIER_FAKE_DRAW_FILE};
for ($draw_file, $size_file) { s/%t/$ENV{ATELIER_TERMINAL_ID} \/\/ ''/e if defined; }
sub size_line { my ($rows, $cols) = split ' ', (qx(stty size 2>/dev/null) // ''); append_file($size_file, ($cols // 0) . 'x' . ($rows // 0) . "\n"); }
# The keys typed within 250 ms (undef: none yet; '': the terminal is gone). It waits in select, so a signal never cuts
# a read; a size changed meanwhile is recorded first.
# ATELIER_FAKE_KEYS_FILE (a path, opt-in): what is typed is written there, a line in hexadecimal for each read, and
# nothing here answers it: the test is Claude Code's box. The events are still this one's, whatever comes in the same read
# before them or behind them; one that isn't whole yet waits for the rest of it.
my ($keys, $cut) = (undef, '');
sub keys_in {
  if ($winched) { $winched = 0; size_line(); }
  return undef unless $keys->can_read($draw_file ? 0.02 : 0.25);
  my $n = sysread(STDIN, my $chunk, 4096);
  if ($n) {
    $chunk = $cut . $chunk;
    $cut = $chunk =~ s/(\e\](?:e(?:v(?::[^\a]*\a?)?)?)?)\z// ? $1 : '';
    $chunk =~ s/\e\](ev:[^\a]*)\a[\r\n]/$1\r/g;
    return length $chunk ? $chunk : undef unless $ENV{ATELIER_FAKE_KEYS_FILE};
    $cut = $chunk =~ s/(ev:[^\r\n]*)\z// ? $1 : '' unless $cut;
    my $events = join '', $chunk =~ /ev:[^\r\n]*[\r\n]/g;
    $chunk =~ s/ev:[^\r\n]*[\r\n]//g;
    append_file($ENV{ATELIER_FAKE_KEYS_FILE}, unpack('H*', $chunk) . "\n") if length $chunk;
    return length $events ? $events : undef;
  }
  return defined $n || !$!{EINTR} ? '' : undef;
}
# A permission asked on cue: a Bash call in the transcript, its PreToolUse and PermissionRequest, and the dialog in
# place of the prompt box, drawn as Claude Code 2.1.332 draws it, answered with one key: 1 (or 2) runs it ("Build
# finished" in the transcript, PostToolUse, Stop), 3 or Esc declines (the idle notice). Then the prompt box again.
# With ATELIER_FAKE_SWAP_FILE, the build's request answered on the computer gives way to the lint's (`$cmd`), asked
# the same way in the same place.
my $builds = 0;
sub ask_build {
  # `$erased`: the screen below the cursor is clear already (the request before it gone), no prompt box to erase.
  my ($cmd, $what, $erased) = @_ ? @_ : ('npm run build', $ENV{ATELIER_FAKE_ASK_WHAT} // 'Build the app', 0);
  my $use = "toolu_build_${$}_" . ++$builds;
  transcript('assistant', qq({"role":"assistant","content":[{"type":"tool_use","id":"$use","name":"Bash","input":{"command":"$cmd","description":"$what"}}]}));
  send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"$cmd"}}));
  send_hook(qq({"hook_event_name":"PermissionRequest","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"$cmd"}}));
  erase_box() unless $erased;
  my @options = ('Yes', "Yes, and don't ask again for $cmd commands", 'No');
  # Described (ATELIER_FAKE_ASK_WHAT): the description above the command, the command between dashed rules (U+254C).
  my $dashed = "\xE2\x95\x8C" x 40;
  my @request = $ENV{ATELIER_FAKE_ASK_WHAT} ? (" $what", $dashed, "  $cmd", $dashed) : ("  $cmd", "  $what");
  my @rows = ($rule, 'Bash command', @request, 'Do you want to proceed?',
    (map { sprintf '%s %d. %s', ($_ == 0 ? "\xE2\x9D\xAF" : ' '), $_ + 1, $options[$_] } 0..$#options), '', "Esc to cancel \xC2\xB7 Tab to amend");
  print join("\n", @rows);
  # One key: an arrow or a terminal's report is no key; any other is printed back, and the dialog waits on.
  my ($key, $shown) = ('', scalar @rows);
  KEY: for (;;) {
    if ($swap_file && -e $swap_file && $cmd eq 'npm run build') {
      unlink $swap_file;
      # Answered on the computer: the tool runs, and Claude asks for the next one in the dialog's place.
      print "\r\e[" . ($shown - 1) . "A\e[J";
      transcript('user', qq({"role":"user","content":[{"tool_use_id":"$use","type":"tool_result","content":"Build finished","is_error":false}]}), ',"toolUseResult":{"stdout":"Build finished","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":false}');
      send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"$cmd"}}));
      return ask_build('npm run lint', 'Lint the code', 1);
    }
    my $chunk = keys_in();
    next unless defined $chunk;
    last unless length $chunk;
    alarm $linger;
    while (length $chunk) {
      next if $chunk =~ s/^\e(?:\[[0-9;?]*[\x40-\x7e]|O.)//s;
      my $c = substr($chunk, 0, 1, '');
      if ($c =~ /^[123]$/ || $c eq "\e") { $key = $c; last KEY; }
      printf "\nFAKE-CLAUDE key=%02x", ord $c;
      $shown++;
    }
  }
  # The dialog gone: from its last row up to its rule, everything erased.
  print "\r\e[" . ($shown - 1) . "A\e[J";
  if ($key eq '1' || $key eq '2') {
    print 'FAKE-CLAUDE allowed' . ($key eq '2' ? ' always' : '') . " $cmd\n";
    transcript('user', qq({"role":"user","content":[{"tool_use_id":"$use","type":"tool_result","content":"Build finished","is_error":false}]}), ',"toolUseResult":{"stdout":"Build finished","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":false}');
    send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"Bash","tool_input":{"command":"$cmd"}}));
    send_hook(qq({"hook_event_name":"Stop","session_id":"$sid"}));
  } elsif (length $key) {
    print "FAKE-CLAUDE denied $cmd\n";
    send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"idle_prompt","message":"Claude is waiting for your input"}));
  }
  draw_box();
}
# A plan approval asked on cue: ExitPlanMode's PreToolUse, and the dialog in place of the prompt box as Claude Code
# 2.1.332 draws it (the rows from the last rule of tests/fixtures/claude-2.1.332/screens/plan.txt), answered with one
# key: 1 or 2 approves ("FAKE-CLAUDE plan approved"), 3 or Esc keeps planning. Then the prompt box again.
sub ask_plan {
  open(my $fh, '<', File::Basename::dirname(__FILE__) . '/../fixtures/claude-2.1.332/screens/plan.txt') or die "plan.txt: $!";
  my @screen = map { s/\s+$//r } <$fh>;
  close $fh;
  my ($top) = grep { $screen[$_] =~ /^\s*(?:\xE2\x94\x80){10}/ } reverse 0..$#screen;
  my @rows = @screen[$top..$#screen];
  pop @rows while @rows && !length $rows[-1];
  send_hook(qq({"hook_event_name":"PreToolUse","session_id":"$sid","tool_name":"ExitPlanMode","tool_input":{"plan":"Append a line"}}));
  erase_box();
  print join("\n", @rows);
  my $key = '';
  KEY: for (;;) {
    my $chunk = keys_in();
    next unless defined $chunk;
    last unless length $chunk;
    alarm $linger;
    while (length $chunk) {
      next if $chunk =~ s/^\e(?:\[[0-9;?]*[\x40-\x7e]|O.)//s;
      my $c = substr($chunk, 0, 1, '');
      if ($c =~ /^[123]$/ || $c eq "\e") { $key = $c; last KEY; }
    }
  }
  print "\r\e[" . (@rows - 1) . "A\e[J";
  if ($key eq '1' || $key eq '2') {
    print "FAKE-CLAUDE plan approved\n";
    send_hook(qq({"hook_event_name":"PostToolUse","session_id":"$sid","tool_name":"ExitPlanMode","tool_input":{"plan":"Append a line"}}));
  } elsif (length $key) {
    print "FAKE-CLAUDE plan kept\n";
    send_hook(qq({"hook_event_name":"Notification","session_id":"$sid","notification_type":"idle_prompt","message":"Claude is waiting for your input"}));
  }
  draw_box();
}
if ($conversation) {
  require IO::Select;
  require File::Basename;
  $keys = IO::Select->new(\*STDIN);
  $tty = POSIX::Termios->new; $tty->getattr(0); $tty_lflag = $tty->getlflag;
  $tty->setlflag($tty_lflag & ~(POSIX::ECHO() | POSIX::ICANON())); $tty->setcc(POSIX::VMIN(), 1); $tty->setcc(POSIX::VTIME(), 0); $tty->setattr(0, POSIX::TCSANOW());
  if ($size_file) { $SIG{WINCH} = sub { $winched = 1 }; size_line(); }
  # Bracketed paste asked for, as Claude Code asks for it: pastes then arrive marked.
  print "\e[?2004h";
  draw_box();
  # A bracketed paste is kept whole until it ends, then folded as Claude Code 2.1.334 folds one: over 800 characters
  # or more than two line breaks, the box shows "[Pasted text #N +M lines]" in its place.
  my ($buf, $paste, $pasted, $pastes) = ('', 0, '', 0);
  for (;;) {
    if ($ask_file && -e $ask_file) { unlink $ask_file; ask_build(); }
    if ($plan_file && -e $plan_file) { unlink $plan_file; ask_plan(); }
    if ($draw_file && open(my $h, '<:raw', $draw_file)) { local $/; my $its = <$h>; close $h; print $its; unlink $draw_file; }
    my $chunk = keys_in();
    next unless defined $chunk;
    last unless length $chunk;
    alarm $linger;
    $buf .= $chunk;
    my $changed = 0;
    while (length $buf) {
      if ($buf =~ s/^\e\[20([01])~//) {
        $paste = $1 eq '0';
        if (!$paste) {
          my $text = $pasted; utf8::decode($text);
          my $breaks = () = $pasted =~ /\n/g;
          $typed .= length($text) > 800 || $breaks > 2 ? '[Pasted text #' . ++$pastes . ($breaks ? " +$breaks line" . ($breaks > 1 ? 's' : '') : '') . ']' : $pasted;
          ($pasted, $changed) = ('', 1);
        }
        next;
      }
      # ATELIER_FAKE_ECHO_ESC (opt-in): a lone Esc (Claude Code's interrupt) is printed back above the box.
      if ($ENV{ATELIER_FAKE_ECHO_ESC} && $buf =~ s/^\e(?![\[O])//) { erase_box(); print "FAKE-CLAUDE esc\n"; draw_box(); next; }
      next if $buf =~ s/^\e(?:\[[0-9;?]*[\x40-\x7e]|O.)?//s;
      my $c = substr($buf, 0, 1, '');
      if (($c eq "\r" || $c eq "\n") && !$paste) { if (length $typed) { send_typed(); $changed = 0; } }
      elsif ($paste && ($c eq "\r" || $c eq "\n")) { $pasted .= "\n"; }
      elsif ($paste && ($c eq "\t" || ord($c) >= 0x20)) { $pasted .= $c; }
      # Backspace: the last character (UTF-8 bytes).
      elsif ($c eq "\x7f" || $c eq "\b") { $changed = 1 if $typed =~ s/(?:[\x00-\x7f]|[\xc0-\xff][\x80-\xbf]*)$//; }
      elsif ($c eq "\t" || ord($c) >= 0x20) { $typed .= $c; $changed = 1; }
    }
    if ($changed) { erase_box(); draw_box(); }
  }
  $tty->setlflag($tty_lflag); $tty->setattr(0, POSIX::TCSANOW()); $tty = undef;
}
while (my $next = <STDIN>) {
  chomp $next; $next =~ s/\r$//; $next =~ s/^\e\](ev:.*)\a$/$1/;
  typed_line($next);
  alarm $linger;
}
sleep 30;
