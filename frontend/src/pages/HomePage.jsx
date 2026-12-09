import FeatureStrip from '../components/home/FeatureStrip'
import HeroSection from '../components/home/HeroSection'
import HowItWorks from '../components/home/HowItWorks'
import { APP_NAME, APP_TAGLINE } from '../constants/appConfig'

export default function HomePage() {
  return (
    <>
      <title>{`${APP_NAME} · ${APP_TAGLINE}`}</title>
      <HeroSection />
      <FeatureStrip />
      <HowItWorks />
    </>
  )
}
