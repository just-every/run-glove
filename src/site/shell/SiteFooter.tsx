import { Lockup } from './Lockup'
import { links } from './links'

/** The lockup, then Docs, Source and the licence; below them, who makes Glove. The run site only, never an installation. */
export function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-wrap site-footer-row">
      <Lockup />
      <nav aria-label="Footer"><a href={links.docs}>Docs</a><a href={links.source}>Source</a><a href={links.licence}>MIT licensed</a></nav>
    </div>
    <p className="site-wrap site-footer-maker"><a href={links.maker}>Part of JustEvery</a></p>
  </footer>
}
