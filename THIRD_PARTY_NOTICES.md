# Third-party notices

AI Session Hub code is MIT licensed. Other components retain their own licenses.
The macOS bundle contains LICENSE.txt, THIRD_PARTY_NOTICES.txt, Lucide-LICENSE.txt
and Figtree-LICENSE.txt in Contents/Resources. Keep these files with redistributions.

| Component | Use | License |
| --- | --- | --- |
| Node.js and bundled libraries, including SQLite | Local runtime | See the complete Node.js distribution license in the app |
| @modelcontextprotocol/sdk, gpt-tokenizer, zod, marked | MCP, token counts, validation, Markdown | MIT |
| smol-toml | Configuration | BSD-3-Clause |
| DOMPurify | HTML sanitization | Apache-2.0 option |
| Astryx Neutral | Adapted color, typography and radius tokens | MIT, copyright (c) 2026 Meta Platforms, Inc. |
| Figtree | Embedded fonts | SIL OFL 1.1 |
| Lucide | Static icon sprite | ISC and included upstream notices |
| React, React DOM, esbuild | Build tools | MIT |

See package-lock.json for versions. The build collects runtime license texts using
esbuild's input list. The theme is from https://github.com/meta/astryx.
Client applications and their trademarks belong to their respective owners.
This project is independent and does not distribute those clients.
