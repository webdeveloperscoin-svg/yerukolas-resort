import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { AuthProvider } from './auth/AuthProvider'
import RequireAdmin from './auth/RequireAdmin'
import AdminLayout from './components/AdminLayout'
import { AdminButton, Card, EmptyState } from './components/ui'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Bookings from './pages/Bookings'
import BookingDetail from './pages/BookingDetail'
import NewBooking from './pages/NewBooking'
import Billing from './pages/Billing'
import Invoices from './pages/Invoices'
import InvoiceView from './pages/InvoiceView'
import Rooms from './pages/Rooms'
import RoomTypeEdit, { NewRoomType } from './pages/RoomTypeEdit'
import RoomEdit from './pages/RoomEdit'
import RoomPhotos from './pages/RoomPhotos'
import Hall from './pages/Hall'
import Content from './pages/Content'
import Amenities from './pages/Amenities'
import GalleryAdmin from './pages/GalleryAdmin'
import Guests from './pages/Guests'
import GuestDetail from './pages/GuestDetail'
import HallBookingDetail from './pages/HallBookingDetail'
import Availability from './pages/Availability'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import Appearance from './pages/Appearance'

function AdminNotFound() {
  return (
    <Card>
      <EmptyState icon={Compass} title="Page not found" message="This admin page doesn’t exist." />
      <div className="flex justify-center pb-10">
        <AdminButton to="/admin" variant="dark">
          Go to dashboard
        </AdminButton>
      </div>
    </Card>
  )
}

/** Keeps admin pages out of search engines. */
function NoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])
  return null
}

/**
 * Everything under /admin. Loaded on demand (see App.jsx), so visitors to the
 * public website never download the admin code.
 *
 *   /admin/login                public
 *   /admin                      dashboard        ┐
 *   /admin/bookings[/:ref|/new] bookings         │ active admins only
 *   /admin/bookings/:ref/billing  billing        │
 *   /admin/invoices[/:id]       invoices         │
 *   /admin/rooms                rooms            │ (RequireAdmin)
 *   /admin/rooms/types/:id      room type editor │
 *   /admin/rooms/:roomId        physical room    │
 *   /admin/rooms/:roomId/photos its own photos   │
 *   /admin/rooms/types/new      new room type    │
 *   /admin/availability         room grid + hall calendar
 *   /admin/function-hall        function hall    │ (bookings list + workflow, details, pricing, photos, closures)
 *   /admin/function-hall/bookings/:id  one hall booking: billing, payments, invoice
 *   /admin/content              website copy     │ (hero, about, home sections, contact, footer)
 *   /admin/amenities            amenity list     │
 *   /admin/gallery              public gallery   │
 *   /admin/guests[/:id]         guests, profile  │ (edit, archive, anonymise, delete only without history)
 *   /admin/reports              reports          │ (revenue, bookings, occupancy, cash, GST, rooms, hall; CSV + print)
 *   /admin/settings             settings         ┘
 */
export default function AdminApp() {
  return (
    <AuthProvider>
      <NoIndex />
      <Routes>
        <Route path="login" element={<Login />} />
        <Route
          element={
            <RequireAdmin>
              <AdminLayout />
            </RequireAdmin>
          }
        >
          <Route index element={<Dashboard />} />
          <Route path="bookings" element={<Bookings />} />
          <Route path="bookings/new" element={<NewBooking />} />
          <Route path="bookings/:reference/billing" element={<Billing />} />
          <Route path="bookings/:reference" element={<BookingDetail />} />
          <Route path="invoices" element={<Invoices />} />
          <Route path="invoices/:invoiceId" element={<InvoiceView />} />
          <Route path="rooms" element={<Rooms />} />
          <Route path="rooms/types/new" element={<NewRoomType />} />
          <Route path="rooms/types/:id" element={<RoomTypeEdit />} />
          <Route path="rooms/:roomId" element={<RoomEdit />} />
          <Route path="rooms/:roomId/photos" element={<RoomPhotos />} />
          <Route path="availability" element={<Availability />} />
          <Route path="function-hall" element={<Hall />} />
          <Route path="function-hall/bookings/:id" element={<HallBookingDetail />} />
          <Route path="hall" element={<Navigate to="/admin/function-hall" replace />} />
          <Route path="content" element={<Content />} />
          <Route path="amenities" element={<Amenities />} />
          <Route path="gallery" element={<GalleryAdmin />} />
          <Route path="guests" element={<Guests />} />
          <Route path="guests/:id" element={<GuestDetail />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<Settings />} />
          <Route path="appearance" element={<Appearance />} />
          <Route path="*" element={<AdminNotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  )
}
