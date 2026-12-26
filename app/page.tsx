import App from '../src/App'

export default function Page() {
  return <App apiUrl={process.env.NEXT_PUBLIC_TWIGGY_API_URL || 'http://localhost:8000'} />
}
