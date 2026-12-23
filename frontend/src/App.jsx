import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Account, ForcedPassword } from './pages/Account.jsx';
import { Audit } from './pages/Audit.jsx';
import { Delegations } from './pages/Delegations.jsx';
import { DemoAuthenticator } from './pages/DemoAuthenticator.jsx';
import { Login } from './pages/Login.jsx';
import { NewRequest } from './pages/NewRequest.jsx';
import { NotFound } from './pages/NotFound.jsx';
import { Overview } from './pages/Overview.jsx';
import { Policies } from './pages/Policies.jsx';
import { RequestDetail } from './pages/RequestDetail.jsx';
import { Requests } from './pages/Requests.jsx';
import { Security } from './pages/Security.jsx';
import { Users } from './pages/Users.jsx';
import { Verify } from './pages/Verify.jsx';
import { SessionProvider, useSession } from './session.jsx';
import { Layout } from './ui/Layout.jsx';

function Private() {
  const { user } = useSession();
  if (!user) return <Login />;
  if (user.mustChangePassword) return <ForcedPassword />;
  const admin = user.role === 'admin';
  const home = <Navigate to={admin ? '/security' : '/overview'} replace />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={home} />
        <Route path="login" element={home} />
        <Route path="requests" element={<Requests />} />
        <Route path="requests/:id" element={<RequestDetail />} />
        <Route path="delegations" element={<Delegations />} />
        <Route path="policies" element={<Policies />} />
        <Route path="account" element={<Account />} />
        {!admin && <Route path="overview" element={<Overview />} />}
        {!admin && <Route path="requests/new" element={<NewRequest />} />}
        {admin && <Route path="security" element={<Security />} />}
        {admin && <Route path="audit" element={<Audit />} />}
        {admin && <Route path="users" element={<Users />} />}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Routes>
          <Route path="/verify/:publicId?" element={<Verify />} />
          <Route path="/demo/authenticator" element={<DemoAuthenticator />} />
          <Route path="*" element={<Private />} />
        </Routes>
      </SessionProvider>
    </BrowserRouter>
  );
}
