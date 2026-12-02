import {
  FLIGHT_STOPS,
  SECTION_IDS,
  createFlightCurves,
} from '../../config/flightStops'

export const PORTFOLIO_STOPS = FLIGHT_STOPS.map((stop) => ({
  id: stop.id,
  label: stop.label,
  progress: stop.t,
  cameraPos: stop.cameraPos,
  lookAtPos: stop.lookAt,
  sectionPos: stop.sectionPos,
}))

export { SECTION_IDS, createFlightCurves }
