import { useEffect, useRef, useState } from 'react'
import {
  addFacilityPhoto,
  deleteFacilityPhoto,
  listFacilityPhotos,
  removeFacilityFiles,
  reorderFacilityPhotos,
  setFacilityPhotoAlt,
  signFacilityPaths,
  uploadFacilityPhoto,
} from '../api'
import { Card, ErrorState } from './ui'
import PhotoManager from './PhotoManager'

/* -----------------------------------------------------------------------------
   Photos of one physical room (kind "room") or of the function hall (kind
   "hall"): rows in room_images / function_hall_images (0009), files in the
   private bucket "facility-images", shown through signed links.
   Every change is saved at once; the list is reloaded after a change made
   elsewhere is detected (PHOTOS_CHANGED).
----------------------------------------------------------------------------- */

const toImage = (r) => ({ key: r.id, id: r.id, path: r.path, src: r.src, alt: r.alt ?? '' })

export default function FacilityPhotos({ kind, ownerId, ownerName, title = 'Photos', text, onChange }) {
  const [images, setImages] = useState(null)
  const [error, setError] = useState(null)
  const [nonce, setNonce] = useState(0)
  const imagesRef = useRef([])
  const set = (next) => {
    imagesRef.current = next
    setImages(next)
  }

  useEffect(() => {
    let active = true
    setError(null)
    listFacilityPhotos(kind, ownerId).then(
      (rows) => active && set(rows.map(toImage)),
      (err) => active && setError(err),
    )
    return () => {
      active = false
    }
  }, [kind, ownerId, nonce])

  const changed = (next) => {
    set(next)
    onChange?.(next)
  }
  const reloadOnConflict = (err) => {
    if (err.code === 'PHOTOS_CHANGED' || err.code === 'NOT_SAVED') setNonce((n) => n + 1)
    throw err
  }

  const store = {
    images: images ?? [],
    upload: (file, onProgress) => uploadFacilityPhoto(kind, ownerId, file, onProgress),
    add: async (uploaded) => {
      const row = await addFacilityPhoto(kind, ownerId, uploaded.path, ownerName)
      const urls = await signFacilityPaths([row.storage_path])
      changed([...imagesRef.current, toImage({ ...row, path: row.storage_path, src: urls.get(row.storage_path) ?? null })])
    },
    discard: (uploaded) => removeFacilityFiles([uploaded.path]),
    reorder: async (next) => {
      await reorderFacilityPhotos(kind, ownerId, next.map((i) => i.id)).catch(reloadOnConflict)
      changed(next)
    },
    setAlt: async (image, alt) => {
      await setFacilityPhotoAlt(kind, image.id, alt).catch(reloadOnConflict)
      changed(imagesRef.current.map((i) => (i.id === image.id ? { ...i, alt } : i)))
    },
    remove: async (image) => {
      const result = await deleteFacilityPhoto(kind, image.id).catch(reloadOnConflict)
      changed(imagesRef.current.filter((i) => i.id !== image.id))
      return result
    },
  }

  if (error && !images) {
    return (
      <Card title={title}>
        <ErrorState error={error} onRetry={() => setNonce((n) => n + 1)} />
      </Card>
    )
  }
  return <PhotoManager title={title} store={store} loading={images == null} text={text} />
}
