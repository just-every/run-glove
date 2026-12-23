import { ALTERNATIVE, IMPORTED, KEPT_IN_FILE, START, WHERE } from '../job'
import { links } from '../../shell/links'
import { Chip, Copy, Done, Drawing, Groups, keep, Note, Section } from '../parts'
import '../../styles/sections/move-in.css'

/** A command that wraps only between words, keeping the installer's `install.sh | sh` together. */
function words(line: string) {
  return line.split(/(\S*install\.sh \| sh|\S+)/).map((part, index) => {
    const pipe = /^(.*\/)(install\.sh \| sh)$/.exec(part)
    if (pipe) return <span key={index}><span className="nw">{pipe[1]}</span><wbr /><span className="nw">{pipe[2]}</span></span>
    return part.trim() ? <span key={index} className="nw">{part}</span> : part
  })
}

// Moving in from the client export any Jobber owner can make (MOVE-001): a preview that writes nothing, one button that
// keeps it, an undo, and the possible duplicates to look at (CUST-005); then the one command that starts Glove. That
// export holds customers and properties only; jobs need files saved with the old system's developer access.

export function MoveIn() {
  return <Section id="move-in" className="move-in">
    <div className="mv-grid">
      <Copy id="move-in" eyebrow="Moving in" title={<>Bring your<br /> shop with you.</>}
        note={<Note icon="doc">Past jobs can come too, from Jobber, Housecall Pro or ServiceTitan, but someone technical has to save the files through that system’s developer access. Tested so far with made-up files only. <a href={`${links.docs}/move-in`}>What moves and what does not</a></Note>}>
        Bring your customers from a Jobber export or your own spreadsheet. See what will come across before anything is kept, and undo it if it looks wrong.
      </Copy>
      <Drawing className="mv-import-wrap" label={`Preview of a Jobber client export: ${IMPORTED.map(([what, count]) => `${what} ${count}`).join('; ')}. ${KEPT_IN_FILE}: only in your file. 9 possible duplicates, to merge afterwards. Then: Commit exactly this preview. You can undo it later.`}>
        <div className="card mv-import">
          <p className="mv-title">Jobber clients, preview</p>
          <ul className="mv-rows">{IMPORTED.map(([what, count]) => <li key={what}><Done /><span>{keep(what)}</span><span className="mv-count">{count}</span></li>)}
            <li><Chip name="doc" tone="blue" /><span>{KEPT_IN_FILE}</span><span className="mv-count mv-note">only in your file</span></li></ul>
          <p className="mv-warn"><span className="mv-warn-dot">!</span><Groups parts={['9 possible duplicates', 'you merge them afterwards']} /></p>
          <p className="mv-actions"><span className="drawn-button drawn-main">Commit exactly this preview</span><span>You can undo it later.</span></p>
        </div>
      </Drawing>
      <div className="terminal mv-terminal" role="img" aria-label={`${WHERE} ${START}.Already have Node 22 or later? ${ALTERNATIVE} does the same.`}>
        <div aria-hidden="true"><p className="terminal-dots"><span /><span /><span /></p>
          <p className="terminal-line terminal-comment"><span className="prompt">#</span><span>{WHERE}</span></p>
          <p className="terminal-line"><span className="prompt">$</span><span>{words(START)}</span></p>
          <p className="terminal-line terminal-comment"><span className="prompt">#</span><span>{words(`Already have Node 22 or later? ${ALTERNATIVE}`)}</span></p></div>
      </div>
    </div>
  </Section>
}
