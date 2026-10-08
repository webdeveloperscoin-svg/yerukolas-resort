import { BrowserRouter, HashRouter, Routes, Route } from 'react-router-dom'
import Layout from './components/layout/Layout'
import Home from './pages/Home'
import Rooms from './pages/Rooms'
import RoomDetails from './pages/RoomDetails'
import PhysicalRooms from './pages/PhysicalRooms'
import PhysicalRoomDetails from './pages/PhysicalRoomDetails'
import Amenities from './pages/Amenities'
import GalleryPage from './pages/GalleryPage'
import About from './pages/About'
import Contact from './pages/Contact'
import FunctionHall from './pages/FunctionHall'
import Booking from './pages/Booking'
import BookingConfirmation from './pages/BookingConfirmation'
import NotFound from './pages/NotFound'
import AdminEntry from './admin/AdminEntry' // loads the admin bundle on demand

// Hash routing is available for static hosts without an SPA fallback.
const Router = import.meta.env.VITE_ROUTER_MODE === 'hash' ? HashRouter : BrowserRouter

export default function App() {
  return (
    <Router>
      <Routes>
        <Route path="admin/*" element={<AdminEntry />} />
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="rooms" element={<Rooms />} />
          <Route path="rooms/physical" element={<PhysicalRooms />} />
          <Route path="rooms/physical/:slug" element={<PhysicalRoomDetails />} />
          <Route path="rooms/:slug" element={<RoomDetails />} />
          <Route path="amenities" element={<Amenities />} />
          <Route path="function-hall" element={<FunctionHall />} />
          <Route path="gallery" element={<GalleryPage />} />
          <Route path="about" element={<About />} />
          <Route path="contact" element={<Contact />} />
          <Route path="booking" element={<Booking />} />
          <Route path="booking/confirmation" element={<BookingConfirmation />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Router>
  )
}
