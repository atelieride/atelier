// Files read as text by code that isn't typed with vite/client: main and the tests.
// theme.css, for shared/theme-resolve.ts.
declare module '*.css?raw' {
  const text: string;
  export default text;
}
// A script to be written somewhere as it is (chat/plugin.ts).
declare module '*.js?raw' {
  const text: string;
  export default text;
}
