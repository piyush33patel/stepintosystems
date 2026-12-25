import { STATUSES } from '@/lib/statuses'

export default function StatusBadge({ status }) {
  return <span className="status" data-status={status}>{STATUSES[status]}</span>
}
