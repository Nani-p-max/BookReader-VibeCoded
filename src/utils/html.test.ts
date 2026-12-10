// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { sanitizeHtmlFragment } from './html'

describe('sanitizeHtmlFragment', () => {
  it('strips scripts, styles, event handlers, and inline styles', () => {
    const dirty =
      '<p onclick="evil()">Hello<script>alert(1)</script><style>p{color:red}</style> <span style="position:fixed">world</span></p>'
    const clean = sanitizeHtmlFragment(dirty)
    expect(clean).toContain('Hello')
    expect(clean).toContain('world')
    expect(clean).not.toContain('script')
    expect(clean).not.toContain('onclick')
    expect(clean).not.toContain('style=')
    expect(clean).not.toContain('alert')
  })

  it('neutralizes links', () => {
    const clean = sanitizeHtmlFragment('<a href="https://example.com">link</a>')
    expect(clean).toContain('link')
    expect(clean).not.toContain('href')
  })

  it('rewrites image sources through the resolver and drops unresolvable local images', () => {
    const clean = sanitizeHtmlFragment(
      '<img src="images/pic.jpg" alt="p"><img src="missing.png" alt="m"><img src="data:image/png;base64,AAAA" alt="d">',
      (src) => (src === 'images/pic.jpg' ? 'blob:fake-url' : null),
    )
    expect(clean).toContain('blob:fake-url')
    expect(clean).not.toContain('missing.png')
    expect(clean).toContain('data:image/png;base64,AAAA')
  })
})
