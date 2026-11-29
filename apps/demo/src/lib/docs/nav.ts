/** A page in the sidebar. */
export interface NavPage {
  readonly href: string;
  readonly title: string;
}

/** A titled group of pages in the sidebar. */
export interface NavSection {
  readonly pages: readonly NavPage[];
  readonly title: string;
}

/** The sidebar, in reading order. Prev/next links, page titles and search suggestions use it too. */
export const nav: readonly NavSection[] = [
  {
    pages: [
      { href: "/introduction", title: "Introduction" },
      { href: "/installation", title: "Installation" },
      { href: "/first-atom", title: "Your first atom" },
      { href: "/why-atoms", title: "Why atoms" },
    ],
    title: "Getting started",
  },
  {
    pages: [
      { href: "/reading-and-writing", title: "Reading and writing" },
      { href: "/derived-atoms", title: "Derived atoms" },
      { href: "/lifetimes", title: "Lifetimes" },
      { href: "/families", title: "Families" },
      { href: "/scoped-atoms", title: "Scoped atoms" },
      { href: "/refs", title: "AtomRef" },
    ],
    title: "Atoms",
  },
  {
    pages: [
      { href: "/effect-basics", title: "Effect basics" },
      { href: "/async-atoms", title: "Async atoms" },
      { href: "/suspense", title: "Suspense" },
      { href: "/services", title: "Services and runtimes" },
      { href: "/mutations", title: "Mutations" },
      { href: "/forms", title: "Forms" },
      { href: "/streams", title: "Streams" },
      { href: "/effect-code", title: "Atoms in Effect code" },
      { href: "/errors", title: "Errors" },
    ],
    title: "Async",
  },
  {
    pages: [
      { href: "/rpc", title: "RPC" },
      { href: "/http", title: "HTTP API" },
    ],
    title: "Remote APIs",
  },
  {
    pages: [
      { href: "/server-rendering", title: "Server rendering" },
      { href: "/hydration", title: "Hydration" },
      { href: "/sveltekit", title: "SvelteKit" },
      { href: "/browser", title: "Browser atoms" },
    ],
    title: "Server and browser",
  },
  {
    pages: [
      { href: "/testing", title: "Testing" },
      { href: "/devtools", title: "Devtools" },
      { href: "/cookbook", title: "Cookbook" },
      { href: "/migrating-from-react", title: "Migrating from atom-react" },
      { href: "/troubleshooting", title: "Troubleshooting" },
    ],
    title: "Guides",
  },
  {
    // Generated from the library's source by vite/api-reference.ts, which fails the build if a
    // module is missing here.
    pages: [
      { href: "/reference", title: "API overview" },
      { href: "/reference/Form", title: "Form" },
      { href: "/reference/Hooks", title: "Hooks" },
      { href: "/reference/Inspector", title: "Inspector" },
      { href: "/reference/RegistryContext", title: "RegistryContext" },
      { href: "/reference/ScopedAtom", title: "ScopedAtom" },
      { href: "/reference/SvelteKit", title: "SvelteKit" },
    ],
    title: "API reference",
  },
];

/** Every page, in reading order. */
export const pages: readonly NavPage[] = nav.flatMap(
  (section) => section.pages
);

/** The address of a page's Markdown (`src/lib/docs/llms.ts`), such as `/streams.md`. */
export const markdownHref = (href: string) => `${href}.md`;

/** The pages either side of `pathname`, for the links at the foot of a page. */
export interface Neighbors {
  readonly next: NavPage | undefined;
  readonly page: NavPage | undefined;
  readonly previous: NavPage | undefined;
}

export const neighbors = (pathname: string): Neighbors => {
  const index = pages.findIndex((page) => page.href === pathname);
  if (index === -1) {
    return { next: undefined, page: undefined, previous: undefined };
  }
  return {
    next: pages[index + 1],
    page: pages[index],
    previous: pages[index - 1],
  };
};
