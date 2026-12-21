/**
 * Kiosk definitions for Complete Trip application
 * Each kiosk entry contains configuration settings that can be overridden by URL parameters
 */

const DEFAULT_ORGANIZATION_ID = '3738f2ea-ddc0-4d86-9a8a-4f2ed531a486';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const kioskDefinitions = {
  // Buffalo General Medical Center Lobby
  bgmclobby: {
    device: {
      model: "Redyref 43-inch indoor kiosk running Engage",
      screen: "large",
      orientation: "portrait",
      hasKeyboard: false
    },
    organizationId: DEFAULT_ORGANIZATION_ID,
    displayName: "Buffalo General Medical Center Lobby",
    description: "Main lobby kiosk at Buffalo General Medical Center",
    location: {
      lng: -78.8664400,
      lat: 42.9005780
    },
    pickupPoint: {
      lng: -78.866774,
      lat: 42.900396
    },
    pickupDescription: "NFTA paratransit stop at the High Street entrance",
    pickupDescriptionEs: "Parada de paratránsito de NFTA en la entrada de High Street",
    pickupAddress: "100 High St, Buffalo, NY 14203",
    kioskDirections: {
      en: "Exit the building and look for the NFTA paratransit stop located at the light pole to the right of the building exit on High Street.",
      es: "Salga del edificio y busque la parada de paratránsito de NFTA ubicada en el poste de luz a la derecha de la salida del edificio en High Street."
    },
    pickupImagePath: "/stops/bgmc-pickup.jpg",
    walkUpBooking: true,
    // defaultDestinations: [
    //   {
    //     name: "Oishei Children's Hospital",
    //     location: { lng: -78.8683900, lat: 42.8998600 }
    //   },
    //   {
    //     name: "Roswell Park Cancer Institute",
    //     location: { lng: -78.8650800, lat: 42.8997500 }
    //   }
    // ],
    showShuttle: true,
    showPublicTransit: true
  },

  // NFTA Summer-Best Light Rail Station
  summerbest: {
    device: {
      model: "Redyref 43-inch indoor kiosk running Engage",
      screen: "large",
      orientation: "portrait",
      hasKeyboard: false
    },
    organizationId: DEFAULT_ORGANIZATION_ID,
    displayName: "NFTA Summer-Best Station",
    description: "Light rail station kiosk at Summer-Best",
    location: {
      lng: -78.867528,
      lat: 42.904736
    },
    pickupPoint: {
      lng: -78.867576,
      lat: 42.904554
    },
    pickupDescription: "Summer-Best Station main entrance",
    pickupDescriptionEs: "Entrada principal de la estación Summer-Best",
    pickupAddress: "22 Best St, Buffalo, NY 14209",
    kioskDirections: {
      en: "The shuttle will arrive directly outside the front doors of the Summer-Best Station on Best Street. Wait near the station entrance.",
      es: "El transporte llegará directamente afuera de las puertas principales de la estación Summer-Best en Best Street. Espere cerca de la entrada de la estación."
    },
    pickupImagePath: "/stops/summer-best-station-pickup.jpg",
    walkUpBooking: true,
    // defaultDestinations: [
    //   {
    //     name: "Buffalo General Medical Center",
    //     location: { lng: -78.8664400, lat: 42.9005780 }
    //   },
    //   {
    //     name: "Buffalo Niagara Medical Campus",
    //     location: { lng: -78.8680000, lat: 42.9000000 }
    //   }
    // ],
    showShuttle: true,
    showPublicTransit: true
  },

  // Tops on Jefferson Avenue
  topsjefferson: {
    device: {
      model: "Samsung Galaxy Tab A11+ (SM-X230)",
      screen: "tablet",
      orientation: "portrait",
      hasKeyboard: true
    },
    organizationId: DEFAULT_ORGANIZATION_ID,
    displayName: "Tops Jefferson",
    description: "Kiosk at the Tops on Jefferson Avenue",
    location: {
      lng: -78.852956,
      lat: 42.90972
    },
    pickupPoint: {
      lng: -78.852956,
      lat: 42.90972
    },
    pickupDescription: "Front of the Tops store, under the Tops sign",
    pickupDescriptionEs: "Frente a la tienda Tops, debajo del letrero de Tops",
    pickupAddress: "1275 Jefferson Ave, Buffalo, NY 14208",
    kioskDirections: {
      en: "Exit through the front doors of the store. Wait in front of the building. The shuttle will arrive there.",
      es: "Salga por las puertas principales de la tienda. Espere frente al edificio. El transporte llegará allí."
    },
    pickupImagePath: "/stops/tops-jefferson-pickup.jpg",
    walkUpBooking: true,
    showShuttle: true,
    showPublicTransit: true
  }
};

/**
 * Gets current kiosk configuration by parsing URL parameters
 * URL params override defaults defined in kioskDefinitions
 * @returns {Object|null} The kiosk configuration or null if not in kiosk mode
 */
export const getCurrentKioskConfig = () => {
  const queryParams = new URLSearchParams(window.location.search);
  const mode = queryParams.get('mode');

  // Only provide kiosk config if in kiosk mode
  if (mode !== 'kiosk') {
    return null;
  }

  // A missing kiosk= value picks no real location; it gets the blank definition below.
  const kioskId = queryParams.get('kiosk');
  const urlLocation = queryParams.get('location');
  const urlPickup = queryParams.get('pickup');
  const urlDisplayName = queryParams.get('displayName');
  const urlDescription = queryParams.get('description');
  const urlPickupDescription = queryParams.get('pickupDescription');
  const urlPickupAddress = queryParams.get('pickupAddress');
  const urlShowShuttle = queryParams.get('showShuttle');
  const urlShowPublicTransit = queryParams.get('showPublicTransit');

  // Get the base kiosk configuration or use a default empty config
  const baseConfig = (kioskId && kioskDefinitions[kioskId]) ? kioskDefinitions[kioskId] : {
    // No place name on a public screen. The pickup at 0,0 is a placeholder that canSummonFromKiosk refuses.
    displayName: "",
    description: "Kiosk",
    location: { lng: 0, lat: 0 },
    pickupPoint: { lng: 0, lat: 0 },
    pickupDescription: "",
    pickupAddress: "",
    showShuttle: false,
    showPublicTransit: true
  };

  const config = { ...baseConfig };

  // Override location if provided in URL
  if (urlLocation) {
    try {
      const coordinates = urlLocation.split(',');
      if (coordinates.length === 2) {
        config.location = {
          lng: parseFloat(coordinates[0]),
          lat: parseFloat(coordinates[1])
        };
      }
    } catch (error) {
      console.error('Invalid location format in URL parameters', error);
    }
  }

  // Override pickup point if provided
  if (urlPickup) {
    try {
      const coordinates = urlPickup.split(',');
      if (coordinates.length === 2) {
        config.pickupPoint = {
          lng: parseFloat(coordinates[0]),
          lat: parseFloat(coordinates[1])
        };
      }
    } catch (error) {
      console.error('Invalid pickup format in URL parameters', error);
    }
  }

  // Override other properties if provided
  if (urlDisplayName) config.displayName = urlDisplayName;
  if (urlDescription) config.description = urlDescription;
  if (urlPickupDescription) {
    config.pickupDescription = urlPickupDescription;
    // The address names its own pickup, so a Spanish line for the defined place would show a different place.
    config.pickupDescriptionEs = '';
  }
  if (urlPickupAddress) config.pickupAddress = urlPickupAddress;
  if (urlShowShuttle !== null) {
    config.showShuttle = urlShowShuttle === 'true';
  }
  if (urlShowPublicTransit !== null) {
    config.showPublicTransit = urlShowPublicTransit === 'true';
  }

  return config;
};

/**
 * Whether the shuttle may be called from this page: the address must name its
 * kiosk and the kiosk must have a real pickup spot, never the 0,0 placeholder.
 */
export const canSummonFromKiosk = (config = getCurrentKioskConfig()) => {
  if (!config || !new URLSearchParams(window.location.search).get('kiosk')) return false;
  const { lng, lat } = config.pickupPoint || {};
  return Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0);
};

/**
 * The organization that rides from this kiosk are booked for. A test build
 * (VITE_KIOSK_ALLOW_ORG_OVERRIDE=true) may switch it with ?org=<uuid>;
 * production builds ignore that parameter.
 */
export const getKioskOrganizationId = () => {
  const base = getCurrentKioskConfig()?.organizationId ?? DEFAULT_ORGANIZATION_ID;
  if (import.meta.env.VITE_KIOSK_ALLOW_ORG_OVERRIDE !== 'true') return base;
  const requested = new URLSearchParams(window.location.search).get('org');
  return requested && UUID_PATTERN.test(requested) ? requested : base;
};

/**
 * Creates a trip origin point from the current kiosk configuration
 * @returns {Object|null} The trip origin object or null if not in kiosk mode
 */
export const getKioskOrigin = () => {
  const kioskConfig = getCurrentKioskConfig();

  if (!kioskConfig) {
    return null;
  }

  return {
    description: "",
    distance: 0,
    point: {
      lat: kioskConfig.location.lat,
      lng: kioskConfig.location.lng
    },
    text: kioskConfig.displayName || "Kiosk",
    title: kioskConfig.displayName || "Kiosk"
  };
};

export default kioskDefinitions;
