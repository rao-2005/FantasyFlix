import { useState, useEffect } from 'react';

// Use user-agent sniffing as requested by the user, instead of purely screen size
export function useDeviceDetect() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const userAgent = typeof window.navigator === 'undefined' ? '' : navigator.userAgent;
    
    // Check for common mobile and tablet identifiers
    const mobileRegex = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;
    const isMobileDevice = Boolean(userAgent.match(mobileRegex));
    
    setIsMobile(isMobileDevice);
  }, []);

  return { isMobile, isDesktop: !isMobile };
}
