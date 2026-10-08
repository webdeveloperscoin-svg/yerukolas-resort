import Button from '../components/ui/Button'
import { useSeo } from '../lib/seo'

/**
 * Full-page message. Defaults to "page not found"; RoomDetails reuses the same
 * layout (with different text) when room data can't be loaded.
 */
export default function NotFound({
  eyebrow = 'Page not found',
  title = 'This path leads nowhere',
  message = 'The page you’re looking for may have moved. Let’s get you back to the resort.',
  seo = true,
}) {
  useSeo(seo ? { title: 'Page not found', description: 'This page doesn’t exist at Yerukola’s Resort.', noindex: true } : null)
  return (
    <section className="mx-auto flex min-h-[75vh] max-w-2xl flex-col items-center justify-center px-6 pt-28 pb-20 text-center">
      <p className="eyebrow text-gold-deep">{eyebrow}</p>
      <h1 className="mt-5 text-5xl font-light sm:text-6xl">{title}</h1>
      <p className="mt-6 text-stone">{message}</p>
      <div className="mt-10 flex flex-col gap-3 sm:flex-row">
        <Button to="/" variant="dark">
          Back to Home
        </Button>
        <Button to="/rooms" variant="outline">
          View Rooms
        </Button>
      </div>
    </section>
  )
}
