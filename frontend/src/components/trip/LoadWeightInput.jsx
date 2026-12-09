import { Weight } from 'lucide-react'
import Input from '../common/Input'

export default function LoadWeightInput({ value, onChange, error }) {
  return (
    <div>
      <Input
        label="Load Weight (lbs)"
        icon={Weight}
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 40000"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        error={error}
        hint="Load weight is used when evaluating wind-related weather risk."
        className="[&_input]:h-11"
      />
    </div>
  )
}
