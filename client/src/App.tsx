import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout, { PageLoader } from './components/layout/Layout';
import ErrorBoundary, { PageBoundary } from './components/layout/ErrorBoundary';
import { pageLoaders } from './lib/preload';

// Lazy load pages for code splitting. The same imports are started early, with each page's data, by lib/preload.ts.
const MapView = lazy(pageLoaders.map);
const Explore = lazy(pageLoaders.explore);
const EntityDetail = lazy(pageLoaders.entity);
const SignIn = lazy(pageLoaders.signIn);
const Me = lazy(pageLoaders.me);
const Jobs = lazy(pageLoaders.jobs);
const JobDetail = lazy(pageLoaders.jobDetail);
const Industry = lazy(pageLoaders.industry);
const Employer = lazy(pageLoaders.employer);
const Settings = lazy(pageLoaders.settings);
const Admin = lazy(pageLoaders.admin);
const NotFound = lazy(pageLoaders.notFound);

function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Navigate to="/map" replace />} />
            <Route element={<Layout />}>
              <Route path="/map" element={<PageBoundary><MapView /></PageBoundary>} />
              {/* The Tree page is gone; old links land on the map. */}
              <Route path="/tree" element={<Navigate to="/map" replace />} />
              <Route path="/explore" element={<PageBoundary><Explore /></PageBoundary>} />
              {/* The import pages are gone; records are added from Admin Tools. */}
              <Route path="/import/*" element={<Navigate to="/admin/add" replace />} />
              <Route path="/companies/:id" element={<PageBoundary><EntityDetail /></PageBoundary>} />
              <Route path="/factories/:id" element={<PageBoundary><EntityDetail /></PageBoundary>} />
              <Route path="/occupations/:id" element={<PageBoundary><EntityDetail /></PageBoundary>} />
              <Route path="/skills/:id" element={<PageBoundary><EntityDetail /></PageBoundary>} />
              <Route path="/tools/:id" element={<PageBoundary><EntityDetail /></PageBoundary>} />
              {/* The industries are a tab of Explore, at their own address. */}
              <Route path="/industries" element={<PageBoundary><Explore /></PageBoundary>} />
              <Route path="/industries/:slug" element={<PageBoundary><Industry /></PageBoundary>} />
              {/* The Atlas of Manufacturing: the Skills tab of Explore as a drawing, at its own address. */}
              <Route path="/atlas" element={<PageBoundary><Explore /></PageBoundary>} />
              <Route path="/sign-in" element={<PageBoundary><SignIn /></PageBoundary>} />
              <Route path="/me" element={<PageBoundary><Me /></PageBoundary>} />
              <Route path="/jobs" element={<PageBoundary><Jobs /></PageBoundary>} />
              {/* A job's address ends in its number; the words before it are for the reader (shared/jobs.ts). */}
              <Route path="/jobs/:company/:career/:serial" element={<PageBoundary><JobDetail /></PageBoundary>} />
              {/* The older address, by id: the page replaces it with the one above. */}
              <Route path="/jobs/:id" element={<PageBoundary><JobDetail /></PageBoundary>} />
              <Route path="/employer" element={<PageBoundary><Employer /></PageBoundary>} />
              <Route path="/settings" element={<PageBoundary><Settings /></PageBoundary>} />
              {/* Admin Tools: the index and a page for each thing an admin comes to do (pages/Admin.tsx). */}
              <Route path="/admin/*" element={<PageBoundary><Admin /></PageBoundary>} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
