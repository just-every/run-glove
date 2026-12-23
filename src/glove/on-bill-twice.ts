import type { Row } from './model'

const recorded = / \(used on site\)$/

/** Items that stand on a bill as an agreed line and again as a part recorded on site. Both may be right; only a person can say. */
export const onBillTwice = (lines: Row[] = []): string[] => lines.filter(line => recorded.test(line.description)).flatMap(line => {
  const part = line.description.replace(recorded, '')
  const agreed = lines.some(other => !recorded.test(other.description) && (other.description === part || (line.serviceId && other.serviceId === line.serviceId)))
  return agreed ? [`${part} is on this bill twice: as an agreed line and as a part recorded on site. Check that both were used.`] : []
})
