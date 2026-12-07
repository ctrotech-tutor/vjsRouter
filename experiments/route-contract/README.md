# Route contract spike

This isolated experiment checks the proposed route-to-file and URL-normalization rules. It is not production code and does not start an HTTP server.

## Run

```sh
npm test
```

The route scanner expects a root `index.html` and permits only route `index.html` files, plus root `_layout.html` and `404.html`. It returns a deterministic manifest. The URL helper canonicalizes directory URLs and index-file aliases, keeps query strings separate from route matching, and rejects malformed escapes and encoded separators.

The ASCII-only segment rule, single project-wide layout, and redirect details are proposals. Before implementation, verify the URL behavior against an actual local server and test the built directory tree on a conventional static host.
