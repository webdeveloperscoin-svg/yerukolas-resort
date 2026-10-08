import { removeRoomImageFiles, updateRoomType, uploadRoomImage } from '../api'
import PhotoManager from './PhotoManager'

/* -----------------------------------------------------------------------------
   Photos of a room TYPE — what guests see on the website's room cards and room
   pages. Files go to the public Storage bucket "room-images" (room-types/<id>/…);
   the room type's `images` list keeps their order (first = main photo) and alt
   text. Each change is saved at once, checked against the row version last seen.
   Removing a photo takes it off the list first, then deletes the uploaded file;
   the website's built-in photos (/images/…, no path) are never deleted.
----------------------------------------------------------------------------- */

export default function RoomImages({ row, getRow, onSaved }) {
  const save = async (next) => {
    const current = getRow()
    const saved = await updateRoomType(current.id, { images: next }, current.updated_at)
    onSaved(saved)
  }
  // drop the manager's own fields before saving
  const strip = (img) => Object.fromEntries(Object.entries(img).filter(([k]) => k !== 'key' && k !== 'builtIn'))
  const images = row.images.map((img) => ({ ...img, key: img.path ?? img.src, builtIn: !img.path }))

  const store = {
    images,
    upload: (file, onProgress) => uploadRoomImage(getRow().id, file, onProgress),
    add: async (uploaded) => {
      const current = getRow()
      await save([...current.images, { src: uploaded.src, alt: current.name, path: uploaded.path }])
    },
    discard: (uploaded) => removeRoomImageFiles([uploaded.path]),
    reorder: (next) => save(next.map(strip)),
    setAlt: (image, alt) => save(getRow().images.map((img) => ((img.path ?? img.src) === image.key ? { ...img, alt } : img))),
    remove: async (image) => {
      await save(getRow().images.filter((img) => (img.path ?? img.src) !== image.key))
      const left = image.path ? await removeRoomImageFiles([image.path]) : []
      return { fileLeft: left.length > 0 }
    },
  }

  return (
    <PhotoManager
      title="Photos"
      store={store}
      text={{
        empty: 'No photos yet — the website shows the resort’s general photo for this room until you add some.',
        deleteDescription: (img) =>
          img.builtIn
            ? 'This is one of the website’s built-in photos. It is removed from this room only; the file itself stays with the website.'
            : 'It is removed from this room on the website and the file is deleted from storage. This can’t be undone.',
        lastPhoto: 'This is the last photo — the website will show the resort’s general photo instead.',
        fileLeft:
          'Photo removed from this room. Its file couldn’t be deleted from storage — it isn’t shown anywhere and can be deleted later in Supabase Storage.',
      }}
    />
  )
}
