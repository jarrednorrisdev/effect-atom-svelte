/**
 * A heading's id as mdsvex's `heading_ids` (GitHub's rule) gives it, from its Markdown text:
 * lowercase, with punctuation dropped and spaces as hyphens. Repeats are not numbered here.
 */
export const headingId = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replaceAll(/\s/gu, "-");
