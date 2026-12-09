# vjsRouter Launch Kit

A practical launch package for the published `vjsrouter@0.2.0` project. The written materials deliberately prioritize technical accuracy and an honest maintainer voice. Video production is on hold.

## Documents

- `article-01-build-multi-page-site.md` / `.html`: tested internal technical tutorial copy with maintainer notes. It is a working source, not the published platform copy.
- `article-02-why-i-rebuilt-vjsrouter.md` / `.html`: first-person founder-story draft drawn from the maintainer’s notes.
- `article-01-substack-devto-draft.md` / `.html`: clean shared tutorial copy with internal review notes removed.
- `substack-article-01.html`: standalone Substack version with title, subtitle, and body clearly separated. Published at [Substack](https://ctrotech.substack.com/p/build-a-small-multi-page-site-from?r=5tyg78&utm_campaign=post&utm_medium=web).
- `article-01-devto-draft.md`: Markdown source copy for the live DEV.to post. Its front matter records `published: true` and the Substack canonical URL. Published at [DEV.to](https://dev.to/ctrotech/build-a-small-multi-page-site-from-ordinary-html-files-o7o).
- `article-01-hacker-noon-final.md` and `article-01-hashnode-final.md`: finalized, clean technical Markdown copies ready for those editors.
- `article-02-founder-followup-draft.md` / `.html`: clean copy of the approved founder story for a later follow-up.
- `whatsapp-group-and-status-drafts.html`: group announcement and three-frame WhatsApp Status copy.
- `editorial-and-article-plan.html`: writing standards, verified product facts, sequenced article roadmap, detailed first-article brief, workflow and review checklist.
- `launch-distribution-pack.html`: positioning, WhatsApp announcement and Status sequence, social drafts, Show HN draft, two-week rollout, measurement and release hygiene.
- `drive-index.html`: contents and direct links for the Google Drive launch-kit folder.

Open the HTML files in a browser or convert them to Google Docs. They are self-contained and print-friendly.

## Original graphic assets

For each graphic, both SVG source and PNG export are included under `graphics/`:

- `vjsrouter-social-portrait`: 1080×1350, general feed portrait.
- `vjsrouter-social-square`: 1080×1080, square feed tile.
- `vjsrouter-whatsapp-status`: original combined 1080×1920 WhatsApp Status layout.
- `vjsrouter-whatsapp-status-frame-01` through `-03`: three separate 1080×1920 Status frames designed to be shared in order.
- `vjsrouter-article-cover`: 1600×900, wide article cover.

Graphics use the existing site's ink, paper, moss, coral and blue palette, with an original file-to-route diagram. Rebuild the SVG sources with `python launch-kit/build_graphics.py`. Render PNG exports with `@resvg/resvg-js` (a separate graphics-tool dependency, not a project dependency) by running `node launch-kit/render_graphics.mjs` where that package is resolvable.

## Product guardrails

- Published npm version checked: `0.2.0`.
- Minimum Node.js: `22.18`.
- Quickstart: `npx vjsrouter@latest init my-site`.
- File-based routes from complete HTML documents; local development/validation and static output.
- Not a client-side SPA router; production does not need the vjsRouter server/runtime.
- Claims, command details and public links must be rechecked against current docs before publication.

Article 01 is live on Substack and DEV.to (links above). The HackerNoon and Hashnode copies remain unpublished and ready for their editors. WhatsApp Status assets remain drafts; do not post them without approval. Recheck package details and links before any future distribution.
