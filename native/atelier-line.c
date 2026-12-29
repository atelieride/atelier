/*
 * atelier-line: how a Claude Code session speaks with Atelier's chat on Windows, which has no nc. Claude Code starts it,
 * from the plugin Atelier gives it:
 *
 *   atelier-line line <pipe>   carries what the plugin says to the pipe, and what comes from there back to it, both ways
 *                              at once, until either end goes
 *   atelier-line ask <pipe>    one request of Claude's (stdin): says whose it is, hands it over whole, on a line of its own,
 *                              and prints what comes back, for as long as that takes
 *
 * It decides nothing: with nobody there, or outside an Atelier terminal, a request gets no answer and Claude Code asks in
 * its terminal. It speaks only to a pipe this user made: another account's, given the same name, would hear everything.
 */
#include <windows.h>
#include <aclapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#pragma comment(lib, "advapi32.lib")

#define PIECE 65536
#define BUSY_TRIES 40                     /* ~2 s: its server is between two of those who come */
#define MAX_REQUEST (64 * 1024 * 1024)

/* A read or a write of the pipe, waited for. Both go on at the same time, which a plain handle wouldn't let them. */
static BOOL finish(HANDLE pipe, OVERLAPPED *o, BOOL begun, DWORD *n) {
  if (!begun && GetLastError() != ERROR_IO_PENDING) return FALSE;
  return GetOverlappedResult(pipe, o, n, TRUE);
}

static BOOL hear(HANDLE pipe, HANDLE done, char *to, DWORD size, DWORD *n) {
  OVERLAPPED o = { 0 };
  o.hEvent = done;
  return finish(pipe, &o, ReadFile(pipe, to, size, NULL, &o), n);
}

static BOOL say(HANDLE pipe, HANDLE done, const char *data, DWORD len) {
  while (len > 0) {
    OVERLAPPED o = { 0 };
    DWORD n = 0;
    o.hEvent = done;
    if (!finish(pipe, &o, WriteFile(pipe, data, len, NULL, &o), &n)) return FALSE;
    data += n;
    len -= n;
  }
  return TRUE;
}

/* Everything the pipe says, printed as it comes, until its other end goes. */
static void print(HANDLE pipe) {
  static char buf[PIECE];
  HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE), done = CreateEventW(NULL, TRUE, FALSE, NULL);
  DWORD got = 0;
  while (done && hear(pipe, done, buf, sizeof buf, &got)) {
    for (DWORD at = 0, w = 0; at < got; at += w) if (!WriteFile(out, buf + at, got - at, &w, NULL) || w == 0) return;
  }
}

/* The plugin's words, until it has no more: then the line is over. */
static DWORD WINAPI carry(LPVOID pipe) {
  static char buf[PIECE];
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE), done = CreateEventW(NULL, TRUE, FALSE, NULL);
  DWORD got = 0;
  while (done && ReadFile(in, buf, sizeof buf, &got, NULL) && got > 0 && say(pipe, done, buf, got)) { }
  ExitProcess(0);
}

static char *read_all(HANDLE in, DWORD *len) {
  DWORD size = PIECE, got = 0;
  char *buf = malloc(size);
  for (*len = 0; buf; *len += got) {
    if (*len == size) {
      char *more = size >= MAX_REQUEST ? NULL : realloc(buf, size *= 2);
      if (!more) { free(buf); return NULL; }
      buf = more;
    }
    if (!ReadFile(in, buf + *len, size - *len, &got, NULL) || got == 0) break;
  }
  return buf;
}

/* The pipe's owner is this user; or the administrators, whose own things an elevated Atelier's are. */
static BOOL is_ours(HANDLE pipe) {
  PSID owner = NULL;
  PSECURITY_DESCRIPTOR about = NULL;
  HANDLE token = NULL;
  union { TOKEN_USER user; BYTE room[sizeof(TOKEN_USER) + SECURITY_MAX_SID_SIZE]; } me;
  DWORD n = 0;
  BOOL ours = FALSE;
  if (GetSecurityInfo(pipe, SE_KERNEL_OBJECT, OWNER_SECURITY_INFORMATION, &owner, NULL, NULL, NULL, &about) != ERROR_SUCCESS || !owner) return FALSE;
  if (IsWellKnownSid(owner, WinBuiltinAdministratorsSid)) ours = TRUE;
  else if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    ours = GetTokenInformation(token, TokenUser, &me, sizeof me, &n) && EqualSid(owner, me.user.User.Sid);
    CloseHandle(token);
  }
  LocalFree(about);
  return ours;
}

/* Whoever answers there can't act as this user (SECURITY_ANONYMOUS). */
static HANDLE come(const char *name) {
  if (strncmp(name, "\\\\.\\pipe\\", 9) != 0) return INVALID_HANDLE_VALUE;
  for (int i = 0; i < BUSY_TRIES; i++) {
    HANDLE pipe = CreateFileA(name, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS, NULL);
    if (pipe != INVALID_HANDLE_VALUE || GetLastError() != ERROR_PIPE_BUSY) return pipe;
    WaitNamedPipeA(name, 50);
  }
  return INVALID_HANDLE_VALUE;
}

static int line(const char *name) {
  HANDLE pipe = come(name);
  if (pipe == INVALID_HANDLE_VALUE) return 1;
  if (!is_ours(pipe)) return 2;
  if (!CreateThread(NULL, 0, carry, pipe, 0, NULL)) return 1;
  print(pipe);
  ExitProcess(0);
}

static void ask(const char *name) {
  char terminal[80], header[128];
  DWORD len = 0, n = GetEnvironmentVariableA("ATELIER_TERMINAL_ID", terminal, sizeof terminal);
  char *request = read_all(GetStdHandle(STD_INPUT_HANDLE), &len);
  if (!request || n == 0 || n >= sizeof terminal || strspn(terminal, "0123456789abcdef-") != n) return;
  HANDLE pipe = come(name), done = CreateEventW(NULL, TRUE, FALSE, NULL);
  if (pipe == INVALID_HANDLE_VALUE || !done || !is_ours(pipe)) return;
  int h = snprintf(header, sizeof header, "{\"ask\":1,\"terminal\":\"%s\"}\n", terminal);
  if (h > 0 && say(pipe, done, header, (DWORD)h) && say(pipe, done, request, len) && say(pipe, done, "\n", 1)) print(pipe);
}

int main(int argc, char **argv) {
  if (argc != 3) return 0;
  if (strcmp(argv[1], "line") == 0) return line(argv[2]);
  if (strcmp(argv[1], "ask") == 0) ask(argv[2]);
  return 0;
}
