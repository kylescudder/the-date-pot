import { IconCircleXFilled } from '@tabler/icons-react'
import { Card, CardContent } from '../ui/card'

export default function NoteCard(props: {
  note: string
  onRemove: () => void
}) {
  return (
    <Card>
      <CardContent>
        <div className='flex items-center justify-between gap-2'>
          <p className='break-words whitespace-pre-wrap'>{props.note}</p>
          <button
            type='button'
            onClick={props.onRemove}
            aria-label='Remove note'
            className='text-destructive min-w-6'
          >
            <IconCircleXFilled />
          </button>
        </div>
      </CardContent>
    </Card>
  )
}
