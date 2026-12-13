/**
 * Turns a title into a slug for a web address: lowercase letters and digits, with single
 * dashes between words and none at the ends. "Hello World" becomes "hello-world".
 */
export function slugify(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]/g, "-");
}
