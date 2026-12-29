# ok cool. — Marketing Studio

Marketing studio website with a looping hero film, campaign concepts, creator pricing and a WhatsApp estimate builder.

Serve the repository root with `python3 -m http.server 8000`. No build step is required. For Vercel, use the Other preset with the repository root as the output directory.

## Services and blog

The site serves static HTML at `/blog/`, `/blog/<slug>/` and `/services/<slug>/`. Each page uses `content.css` and local artwork. The production origin is `https://www.okcool.in`. Vercel serves the directory indexes with trailing slashes.

Edit the guides in `scripts/posts.mjs` or service descriptions in `scripts/services.mjs`. Include the publication date and descriptive image alt text for each new guide. Keep the artwork dimensions in `scripts/build-blog.mjs` up to date. Run `node scripts/build-blog.mjs` from the repository root and commit the generated pages, `sitemap.xml` and `robots.txt` with the source changes. If a slug changes, also remove the old page and redirect its original URL.

The generator leaves the homepage and calculator untouched. For pricing edits, check the service descriptions, guides, homepage and calculator together.

## Live Demo

[Visit the okcool. Vercel demo](https://okcool.vercel.app)
