import { useEffect, useState } from 'react';
import { HomepageShowcase } from './components/HomepageShowcase';
import { SimulatorView } from './components/SimulatorView';
import type { AircraftId } from './sim/types';

export default function App() {
  const [mode, setMode] = useState<'home' | 'sim'>('home');
  const [selectedAircraft, setSelectedAircraft] = useState<AircraftId>('cessna172');
  const [selectedLocation, setSelectedLocation] = useState<string>('sf');
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Listen for Google Maps Platform quota/auth events at top level so banners persist
  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#09111c]">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2 text-xs md:text-sm text-center fixed top-0 left-0 right-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {mode === 'home' ? (
        <HomepageShowcase
          selectedAircraft={selectedAircraft}
          selectedLocation={selectedLocation}
          onSelectAircraft={setSelectedAircraft}
          onSelectLocation={setSelectedLocation}
          onLaunch={() => setMode('sim')}
        />
      ) : (
        <SimulatorView
          initialAircraft={selectedAircraft}
          initialLocation={selectedLocation}
          onExitHome={() => setMode('home')}
        />
      )}
    </div>
  );
}
