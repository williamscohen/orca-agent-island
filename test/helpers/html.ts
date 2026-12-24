// Minimal, dependency-free HTML tree builder for inspecting the panel's
// escaped render output in tests. It parses tags/attributes/text and decodes
// HTML entities; it never executes scripts or loads resources.

export interface DomNode {
  /** Element tag (lowercase), or `null` for a text node / `#document` root. */
  tag: string | null
  attrs: Record<string, string>
  text: string
  children: DomNode[]
  parent: DomNode | null
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
])

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0'
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return match
        }
      }
      return match
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code)
        } catch {
          return match
        }
      }
      return match
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match
  })
}

function makeElement(tag: string): DomNode {
  return { tag, attrs: {}, text: '', children: [], parent: null }
}

function appendChild(parent: DomNode, child: DomNode): void {
  child.parent = parent
  parent.children.push(child)
}

export function parseHtml(html: string): DomNode {
  const root = makeElement('#document')
  const stack: DomNode[] = [root]
  let index = 0
  const pushText = (raw: string): void => {
    if (!raw) return
    appendChild(stack[stack.length - 1], {
      tag: null,
      attrs: {},
      text: decodeHtmlEntities(raw),
      children: [],
      parent: null
    })
  }
  while (index < html.length) {
    const lt = html.indexOf('<', index)
    if (lt < 0) {
      pushText(html.slice(index))
      break
    }
    if (lt > index) pushText(html.slice(index, lt))
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      index = end < 0 ? html.length : end + 3
      continue
    }
    let cursor = lt + 1
    let quote: string | null = null
    while (cursor < html.length) {
      const ch = html[cursor]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      cursor += 1
    }
    if (cursor >= html.length) {
      pushText(html.slice(index))
      break
    }
    const rawTag = html.slice(lt + 1, cursor)
    index = cursor + 1
    if (rawTag.startsWith('!') || rawTag.startsWith('?')) continue
    const closing = /^\s*\/\s*([A-Za-z0-9:-]+)\s*$/.exec(rawTag)
    if (closing) {
      const tag = closing[1].toLowerCase()
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].tag === tag) {
          stack.length = k
          break
        }
      }
      continue
    }
    const selfClosing = /\/\s*$/.test(rawTag)
    const inner = selfClosing ? rawTag.replace(/\/\s*$/, '') : rawTag
    const match = /^\s*([A-Za-z][A-Za-z0-9:-]*)([\s\S]*)$/.exec(inner)
    if (!match) {
      pushText(html.slice(lt, cursor + 1))
      continue
    }
    const tag = match[1].toLowerCase()
    const element = makeElement(tag)
    const attrText = match[2]
    const attrPattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
    let attrMatch: RegExpExecArray | null
    while ((attrMatch = attrPattern.exec(attrText)) !== null) {
      const name = attrMatch[1].toLowerCase()
      const value = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ''
      element.attrs[name] = decodeHtmlEntities(value)
    }
    appendChild(stack[stack.length - 1], element)
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(element)
  }
  return root
}

export function allElements(node: DomNode): DomNode[] {
  const out: DomNode[] = []
  const visit = (current: DomNode): void => {
    for (const child of current.children) {
      if (child.tag !== null && child.tag !== '#document') out.push(child)
      visit(child)
    }
  }
  visit(node)
  return out
}

export function textOf(node: DomNode): string {
  if (node.tag === null) return node.text
  return node.children.map((child) => textOf(child)).join('')
}

export function classesOf(node: DomNode): string[] {
  return (node.attrs.class ?? '').split(/\s+/).filter(Boolean)
}

export function byClass(root: DomNode, className: string): DomNode[] {
  return allElements(root).filter((el) => classesOf(el).includes(className))
}

export function byTag(root: DomNode, tag: string): DomNode[] {
  const wanted = tag.toLowerCase()
  return allElements(root).filter((el) => el.tag === wanted)
}

export function byId(root: DomNode, id: string): DomNode | null {
  return allElements(root).find((el) => el.attrs.id === id) ?? null
}

/** All text and attribute values decoded by the parser (for literal-payload checks). */
export function textAndAttrs(node: DomNode): string {
  const parts: string[] = []
  const visit = (current: DomNode): void => {
    if (current.tag === null) {
      parts.push(current.text)
      return
    }
    for (const value of Object.values(current.attrs)) parts.push(value)
    for (const child of current.children) visit(child)
  }
  visit(node)
  return parts.join('\n')
}
