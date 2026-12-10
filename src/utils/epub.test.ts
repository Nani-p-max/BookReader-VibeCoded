// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { parseEpub } from './epub'

const containerXml = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`

const opfXml = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Sample Book</dc:title>
    <dc:creator>Jane Author</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="chap1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="chap2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`

const navXhtml = `<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><ol>
  <li><a href="chap1.xhtml">Opening</a></li>
  <li><a href="chap2.xhtml#start">Middle</a></li>
</ol></nav></body></html>`

const chap1 = `<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <h1>The First Heading</h1><p>Hello <b>reader</b>.</p><script>evil()</script>
</body></html>`

const chap2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <p id="start">Second chapter body text.</p>
</body></html>`

describe('parseEpub', () => {
  it('extracts metadata, nav titles, and sanitized chapters', async () => {
    const zipped = zipSync({
      'META-INF/container.xml': strToU8(containerXml),
      'OEBPS/content.opf': strToU8(opfXml),
      'OEBPS/nav.xhtml': strToU8(navXhtml),
      'OEBPS/chap1.xhtml': strToU8(chap1),
      'OEBPS/chap2.xhtml': strToU8(chap2),
    })

    const parsed = await parseEpub(new Blob([zipped as BlobPart], { type: 'application/epub+zip' }))

    expect(parsed.title).toBe('Sample Book')
    expect(parsed.author).toBe('Jane Author')
    expect(parsed.chapters).toHaveLength(2)
    expect(parsed.chapters[0]?.title).toBe('Opening')
    expect(parsed.chapters[1]?.title).toBe('Middle')
    expect(parsed.chapters[0]?.html).toContain('Hello')
    expect(parsed.chapters[0]?.html).not.toContain('evil')
    expect(parsed.chapters[1]?.html).toContain('Second chapter body text.')
  })

  it('rejects files without an EPUB container', async () => {
    const notEpub = zipSync({ 'readme.txt': strToU8('hello') })
    await expect(parseEpub(new Blob([notEpub as BlobPart]))).rejects.toThrow()
  })
})
