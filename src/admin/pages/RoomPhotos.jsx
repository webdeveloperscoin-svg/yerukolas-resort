import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Info, Pencil } from 'lucide-react'
import { getRoom } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, EmptyState, ErrorState, PageHeader, Spinner } from '../components/ui'
import FacilityPhotos from '../components/FacilityPhotos'
import { RoomStateBadge, roomPath, typePath } from './Rooms'

/* -----------------------------------------------------------------------------
   /admin/rooms/:roomId/photos — the photos of ONE physical room (Room 1–7),
   independent of every other room and of the room type's website photos.
----------------------------------------------------------------------------- */

export default function RoomPhotos() {
  const { roomId } = useParams()
  const room = useAdminQuery(() => getRoom(roomId), [roomId])
  useAdminTitle(room.data ? `${room.data.name} photos` : 'Room photos')

  if (room.error && !room.data) {
    return (
      <Card>
        <ErrorState error={room.error} onRetry={room.reload} />
      </Card>
    )
  }
  if (room.data === undefined) return <Spinner label="Loading room…" className="py-24" />
  if (!room.data) {
    return (
      <Card>
        <EmptyState title="Room not found" message="The link may be wrong." />
        <div className="flex justify-center pb-10">
          <AdminButton to="/admin/rooms" variant="dark">
            Back to rooms
          </AdminButton>
        </div>
      </Card>
    )
  }
  const r = room.data
  return (
    <div className="space-y-6">
      <Link to="/admin/rooms" className="inline-flex items-center gap-1.5 text-sm text-stone hover:text-charcoal">
        <ArrowLeft aria-hidden size={15} /> Rooms
      </Link>
      <PageHeader
        eyebrow="Physical room photos"
        title={
          <span className="flex flex-wrap items-center gap-3" data-testid="room-photos-title">
            {r.name} <RoomStateBadge room={r} className="font-sans" />
          </span>
        }
        description={`${r.room_type_name} · photos of this particular room`}
        actions={
          <AdminButton to={roomPath(r.id)} icon={Pencil}>
            Edit room
          </AdminButton>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <FacilityPhotos
          kind="room"
          ownerId={r.id}
          ownerName={r.name}
          title={`${r.name} photos`}
          text={{ empty: `No photos of ${r.name} yet.` }}
        />
        <aside>
          <p className="flex gap-2 rounded-[3px] bg-cream px-4 py-3 text-xs leading-relaxed text-stone ring-1 ring-charcoal/6">
            <Info aria-hidden size={14} className="mt-0.5 shrink-0 text-gold-deep" />
            <span>
              These photos belong to {r.name} only and are kept private for staff (e.g. to check a room’s setup). Guests on the website see the{' '}
              <Link to={typePath(r.room_type_id)} className="underline underline-offset-2 hover:text-gold-deep">
                {r.room_type_name}
              </Link>{' '}
              room-type photos.
            </span>
          </p>
        </aside>
      </div>
    </div>
  )
}
