import { sha256, type MappingResult, type SourceBundle } from '../../modules/import-kit/src/d1/index'
import { str } from './export-mapping'
import { fail } from '../model'
import { exportBundle } from './export-reader'
import type { AddJobberRecord } from './jobber-reports'

function jobberStaff(user: any) {
  return {
    name: typeof user.name === 'string' ? user.name : [str(user.name?.first), str(user.name?.last)].filter(Boolean).join(' '),
    email: typeof user.email === 'string' ? user.email : str(user.email?.raw),
    phone: typeof user.phone === 'string' ? user.phone : str(user.phone?.raw),
    active: str(user.status).toUpperCase() === 'ACTIVE',
    operatorId: null, branchId: null, skills: [], hours: [], timeOff: [], zips: [],
  }
}

/** The work reports have assignee names, without account IDs or membership state.
 * A separately saved User query retains that state without granting a sign-in. */
export function addJobberStaff(files: { name: string; text: string }[], bundle: SourceBundle, system: string, add: AddJobberRecord) {
  const users = exportBundle(files, 'jobber', ['users'], 'data')
  const pages = new Map(files.map(file => [Number(/^users-(\d+)/.exec(file.name)?.[1] ?? 1), file]))
  if (pages.size !== files.length) fail('IMPORT_PARSE', 'The saved Jobber user response contains two files for one page.', null, 400)
  for (const [number, file] of pages) {
    const connection = JSON.parse(file.text)?.data?.users
    if (connection?.pageInfo?.hasNextPage && !pages.has(number + 1)) fail('IMPORT_PARSE', `${file.name} indicates another Jobber users page. Include every page before previewing staff.`, null, 400)
  }
  bundle.artifacts.push(...users.artifacts)
  const occurrences = new Set<string>()
  for (const user of users.records) {
    const profile = jobberStaff(user.payload), status = str((user.payload as any).status)
    const targetId = `jobber-csv-technician-${sha256(user.sourceId).slice(0, 24)}`
    const repeated = occurrences.has(user.sourceId)
    const result: MappingResult = { effects: [], unmapped: [] }
    const sourceId = repeated ? sha256(`${user.sourceId}:${user.location.artifact}:${user.location.row}`) : user.sourceId
    if (repeated) result.rejection = 'This user ID already appears in the saved Jobber users.'
    else if (!profile.name || !status) result.rejection = 'The Jobber user needs its source name and membership state.'
    else {
      result.effects.push({ targetKind: 'technicians', targetId, value: {
        ...profile, id: targetId, version: 1, importedStatus: status, source: { system, kind: 'users', id: sourceId },
      } })
      result.unmapped!.push({ field: '', reason: 'Jobber membership state is preserved on the staff profile. The source cannot grant Glove sign-in or recreate Jobber permissions.' })
      for (const field of Object.keys(user.payload as object)) if (!['id', 'name', 'email', 'phone', 'status'].includes(field)) result.unmapped!.push({ field, reason: 'Retained in the source file.' })
    }
    occurrences.add(user.sourceId)
    add('users', sourceId, user.payload as Record<string, any>, user.location.row!, user.artifactHash, user.location.artifact, result)
  }
}
