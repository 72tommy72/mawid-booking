import { Login, Register, CheckInbox, SessionExpired } from './pages/auth/SignIn.jsx';
import { VerifyEmail, ConfirmEmailChange, ForgotPassword, ResetPassword } from './pages/auth/Recovery.jsx';
import { Home, Search, Providers } from './pages/customer/Discover.jsx';
import ProviderPage from './pages/customer/ProviderPage.jsx';
import ServicePage from './pages/customer/ServicePage.jsx';
import ChooseTime from './pages/customer/ChooseTime.jsx';
import ReviewBooking from './pages/customer/ReviewBooking.jsx';
import MyBookings from './pages/customer/MyBookings.jsx';
import BookingDetails from './pages/customer/BookingDetails.jsx';
import WorkspaceBooking from './pages/provider/BookingDetails.jsx';
import { Notifications, Favorites, Waitlist, MyReports, BecomeProvider } from './pages/customer/Activity.jsx';
import { Profile, ProfilePhoto, LanguagePage, ChangeEmail } from './pages/customer/Profile.jsx';
import Security, { TwoFactorSetup, ChangePassword } from './pages/customer/Security.jsx';
import { NotificationSettings, ConfirmPhone, DataAndAccount } from './pages/customer/Settings.jsx';
import Dashboard from './pages/provider/Dashboard.jsx';
import Schedule from './pages/provider/Schedule.jsx';
import { Services, ServiceForm } from './pages/provider/Services.jsx';
import { Hours, TimeOff } from './pages/provider/Availability.jsx';
import { Team, StaffMember } from './pages/provider/Team.jsx';
import { PromoCodes, Reviews } from './pages/provider/Marketing.jsx';
import { BusinessProfile, CalendarSync, Setup } from './pages/provider/Business.jsx';
import Overview from './pages/admin/Overview.jsx';
import { Users, UserDetail, Applications } from './pages/admin/People.jsx';
import { AllBookings, Refunds, AuditLog } from './pages/admin/Operations.jsx';
import { Categories, Reports } from './pages/admin/Content.jsx';

const to = (path, page, options) => ({ path, page, ...options });
const account = { auth: true };
const provider = { auth: true, role: 'PROVIDER', area: 'provider' };
const admin = { auth: true, role: 'ADMIN', area: 'admin' };

export const routes = [
    // customer and account screens draw their own frame; `area` ones sit in the studio shell
    to('/', Home),
    to('/search', Search),
    to('/categories/:slug', Search),
    to('/providers', Providers),
    to('/providers/:id', ProviderPage),
    to('/services/:id', ServicePage),
    to('/services/:id/book', ChooseTime),
    to('/services/:id/confirm', ReviewBooking, account),

    to('/login', Login),
    to('/register', Register),
    to('/check-inbox', CheckInbox),
    to('/session-expired', SessionExpired),
    // these paths are the ones the backend puts in its emails
    to('/verify-email', VerifyEmail),
    to('/confirm-email-change', ConfirmEmailChange),
    to('/forgot-password', ForgotPassword),
    to('/reset-password', ResetPassword),

    to('/bookings', MyBookings, account),
    to('/bookings/:id', BookingDetails, account),
    to('/notifications', Notifications, account),
    to('/favorites', Favorites, account),
    to('/waitlist', Waitlist, account),
    to('/reports', MyReports, account),
    to('/become-a-provider', BecomeProvider, account),
    to('/profile', Profile, account),
    to('/profile/photo', ProfilePhoto, account),
    to('/profile/language', LanguagePage, account),
    to('/settings/email', ChangeEmail, account),
    to('/settings/password', ChangePassword, account),
    to('/settings/phone', ConfirmPhone, account),
    to('/settings/security', Security, account),
    to('/settings/security/2fa', TwoFactorSetup, account),
    to('/settings/notifications', NotificationSettings, account),
    to('/settings/account', DataAndAccount, account),

    to('/provider', Dashboard, provider),
    to('/provider/schedule', Schedule, provider),
    to('/provider/bookings/:id', WorkspaceBooking, provider),
    to('/provider/services', Services, provider),
    to('/provider/services/:id', ServiceForm, provider),
    to('/provider/hours', Hours, provider),
    to('/provider/time-off', TimeOff, provider),
    to('/provider/team', Team, provider),
    to('/provider/team/:id', StaffMember, provider),
    to('/provider/promo-codes', PromoCodes, provider),
    to('/provider/reviews', Reviews, provider),
    to('/provider/profile', BusinessProfile, provider),
    to('/provider/calendar', CalendarSync, provider),
    to('/provider/setup', Setup, provider),

    to('/admin', Overview, admin),
    to('/admin/users', Users, admin),
    to('/admin/users/:id', UserDetail, admin),
    to('/admin/applications', Applications, admin),
    to('/admin/bookings', AllBookings, admin),
    to('/admin/bookings/:id', WorkspaceBooking, admin),
    to('/admin/categories', Categories, admin),
    to('/admin/reports', Reports, admin),
    to('/admin/refunds', Refunds, admin),
    to('/admin/audit', AuditLog, admin),
];
