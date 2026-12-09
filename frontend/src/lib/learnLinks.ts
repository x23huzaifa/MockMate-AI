/**
 * Free learning links for a skill (guide C-3). Official docs or well-known
 * free courses only — no paid platforms, no tracking parameters. Unknown
 * skills get a YouTube search for a free course.
 */
const LINKS: Record<string, string> = {
  html: "https://developer.mozilla.org/en-US/docs/Learn",
  css: "https://developer.mozilla.org/en-US/docs/Learn",
  javascript: "https://developer.mozilla.org/en-US/docs/Learn",
  "responsive design": "https://developer.mozilla.org/en-US/docs/Learn",
  typescript: "https://www.typescriptlang.org/docs/",
  react: "https://react.dev/learn",
  "node.js": "https://nodejs.org/en/learn",
  express: "https://expressjs.com/en/starter/installing.html",
  "rest apis": "https://developer.mozilla.org/en-US/docs/Web/HTTP",
  sql: "https://www.w3schools.com/sql/",
  mysql: "https://dev.mysql.com/doc/refman/8.0/en/tutorial.html",
  git: "https://git-scm.com/book/en/v2",
  docker: "https://docs.docker.com/get-started/",
  python: "https://docs.python.org/3/tutorial/",
  flutter: "https://docs.flutter.dev/get-started",
  dart: "https://dart.dev/language",
  kotlin: "https://kotlinlang.org/docs/getting-started.html",
  firebase: "https://firebase.google.com/docs",
  testing: "https://vitest.dev/guide/",
  "programming fundamentals": "https://www.freecodecamp.org/learn",
  oop: "https://www.freecodecamp.org/learn",
  "data structures": "https://www.freecodecamp.org/learn",
  algorithms: "https://www.freecodecamp.org/learn",
  figma: "https://help.figma.com/",
  "power bi": "https://learn.microsoft.com/en-us/training/powerplatform/power-bi",
  excel: "https://support.microsoft.com/en-us/excel",
  linux: "https://linuxjourney.com/",
  seo: "https://developers.google.com/search/docs/fundamentals/seo-starter-guide",
  "google analytics": "https://skillshop.withgoogle.com/",
  "spoken english": "https://learnenglish.britishcouncil.org/",
  "english grammar": "https://learnenglish.britishcouncil.org/",
  communication: "https://learnenglish.britishcouncil.org/",
};

/** A free place to learn `skill` (always returns an https link). */
export function freeLearnLink(skill: string): string {
  const k = skill.trim().toLowerCase();
  return (
    LINKS[k] ??
    `https://www.youtube.com/results?search_query=${encodeURIComponent(`learn ${skill.trim()} free course`)}`
  );
}
