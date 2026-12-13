'use client'

import { ChangeEvent, useState } from 'react'
import { Restaurants } from '@/lib/models/restaurants'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'

export default function AddRestaurantNote(props: {
  restaurant: Restaurants
  restaurantNote: string
  addNote: (data: string) => void
}) {
  const [note, setNote] = useState<string>('')

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setNote(e.target.value)
  }
  const handleSubmit = async () => {
    // The server keeps notes of 1 to 1000 characters.
    const text = note.trim()
    if (text) props.addNote(text)
  }
  return (
    <div className='p-6'>
      <Label htmlFor='note'>Note</Label>
      <Textarea
        id='note'
        placeholder='Penny for your thoughts?'
        onChange={handleChange}
        maxLength={1000}
        className='mt-2'
      />
      <Button
        type='button'
        onClick={handleSubmit}
        disabled={!note.trim()}
        className='mt-4 w-full'
      >
        {props.restaurant.id === '' ? 'Add' : 'Update'} Note
      </Button>
    </div>
  )
}
