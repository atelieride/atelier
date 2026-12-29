// The line this Claude Code session keeps with Atelier, for its chat.
const SOCK = 'ATELIER_CHAT_SOCK'

export function register(on) {
  on('session.start', ($, e, next) => next(e))
}
