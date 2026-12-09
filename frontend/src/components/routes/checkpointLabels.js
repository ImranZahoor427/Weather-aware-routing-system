export function checkpointName(checkpoint) {
  if (checkpoint.type === 'origin') return 'Origin'
  if (checkpoint.type === 'destination') return 'Destination'
  return `Checkpoint ${checkpoint.index}`
}

export function checkpointShortName(checkpoint) {
  if (checkpoint.type === 'origin') return 'Start'
  if (checkpoint.type === 'destination') return 'End'
  return String(checkpoint.index)
}

export { weatherStatusText as weatherStatusLabel } from '../../utils/formatWeather'

