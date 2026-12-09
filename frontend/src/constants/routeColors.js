export const ROUTE_COLORS = Object.freeze([
  { name: 'Blue', hex: '#2563eb', swatchClass: 'bg-route-1', borderClass: 'border-route-1' },
  { name: 'Purple', hex: '#7c3aed', swatchClass: 'bg-route-2', borderClass: 'border-route-2' },
  { name: 'Teal', hex: '#0e7490', swatchClass: 'bg-route-3', borderClass: 'border-route-3' },
])

export function routeColor(index) {
  return ROUTE_COLORS[index % ROUTE_COLORS.length]
}
