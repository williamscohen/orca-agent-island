# Agent brand icons — attribution notice

Agent Island ships original brand icons so each Coding Agent is identified with
the same recognizable mark Orca displays for it.

## Source and license

- The 35 PNG files in this directory originate from the MIT-licensed
  [`stablyai/orca`](https://github.com/stablyai/orca) repository at
  `src/shared/agent-icons/`. 34 are unmodified originals; `hermes.png` is cropped
  by 1px on each edge (64×64 → 62×62) to remove its baked-in dark outer frame so
  the artwork blends cleanly into the circular full-bleed avatar container. The
  illustration itself is unchanged.
- The ten inline SVG glyphs embedded in `src/agent-brand-data.json` (and mirrored
  in `helper/src/ui/app.js`) are extracted from Orca's MIT-licensed icon
  components (`src/renderer/src/components/status-bar/accounts/provider-icons.tsx`
  and `src/renderer/src/components/agent/icons/agent-icon-glyphs.tsx`), with XML
  namespace attributes removed and no external references.
- Orca is distributed under the MIT License. The original copyright and license
  notice are retained by that project; this repository's own MIT `LICENSE` covers
  the rest of Agent Island.

## Trademarks and usage

All third-party names, logos, trademarks and brand icons remain the property of
their respective owners. They are included here solely to identify the
corresponding Coding Agent that may be running inside Orca. Agent Island is not
affiliated with, sponsored by, or endorsed by any of these brands.

## Bundled PNG brand marks (35 files; `hermes.png` cropped 1px per edge)

| File | Brand / agent key |
| --- | --- |
| `amp.png` | Amp (`amp`) |
| `ante.png` | Ante (`ante`) |
| `antigravity.png` | Antigravity (`antigravity`) |
| `aug.png` | Augment / Auggie (`aug`) |
| `autohand.png` | Autohand (`autohand`) |
| `cline.png` | Cline (`cline`) |
| `codebuddy.png` | CodeBuddy (`codebuddy`) |
| `codebuff.png` | Codebuff (`codebuff`) |
| `command-code.png` | Command Code (`command-code`) |
| `continue.png` | Continue (`continue`) |
| `crush.png` | Crush (`crush`) |
| `cursor.png` | Cursor (`cursor`) |
| `devin.png` | Devin (`devin`) |
| `dsh.png` | DeepSeek Harness (`dsh`) |
| `freebuff.png` | Freebuff (`freebuff`) |
| `gemini.png` | Gemini (`gemini`) |
| `goose.png` | Goose (`goose`) |
| `hermes.png` | Hermes (`hermes`) — 1px dark outer frame cropped (62×62) |
| `jcode.png` | JCode (`jcode`) |
| `kimi.png` | Kimi (`kimi`) |
| `kiro.png` | Kiro (`kiro`) |
| `mimo-code.png` | MiMo Code (`mimo-code`) |
| `minimax-code.png` | MiniMax Code (`minimax-code`) |
| `mistral-vibe.png` | Mistral Vibe (`mistral-vibe`) |
| `muse.png` | Muse (`muse`) |
| `openclaude.png` | OpenClaude (alias resolves to the Claude SVG) |
| `openclaw.png` | OpenClaw (`openclaw`) |
| `prime-agent.png` | Prime Agent (`prime-agent`) |
| `qoder.png` | Qoder (`qoder`) |
| `qoder-cn.png` | Qoder CN (`qoder-cn`) |
| `qwen-code.png` | Qwen Code (`qwen-code`) |
| `reasonix.png` | Reasonix (`reasonix`) |
| `rovo.png` | Rovo Dev (`rovo`) |
| `trae.png` | Trae (`trae`) |
| `zcode.png` | ZCode (`zcode`) |

## Inline SVG originals (10 glyphs)

| Key | Brand | Notes |
| --- | --- | --- |
| `claude` | Claude | 12-ray `#D97757` starburst; aliases include `claude-agent-teams`, `claudecode`, `openclaude` |
| `codex` | Codex / OpenAI | interwoven six-lobe mark, `currentColor`; alias `openai` |
| `copilot` | GitHub Copilot | Primer Octicons shape, `currentColor` |
| `opencode` | OpenCode | square mark, `currentColor`; alias `opencode2` |
| `grok` | Grok | two-stroke mark, `currentColor` |
| `droid` | Factory Droid | black rounded tile with white glyph |
| `aider` | Aider | `currentColor` glyph |
| `pi` | Pi | `currentColor` glyph |
| `omp` | OMP | brand-purple fill (single solid colour, no gradient id collisions) |
| `kilo` | Kilo Code | black tile with `#FAF74F` glyph |

The PNGs are embedded into `src/agent-brand-icons.generated.json` (base64 data
URIs) at build time by `build.mjs`; the shipped plugin and Helper UI never fetch
these assets at runtime and contain no external URLs.
