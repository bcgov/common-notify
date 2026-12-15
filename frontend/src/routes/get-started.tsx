import { createFileRoute } from '@tanstack/react-router'
import GetStarted from '@/pages/get-started/GetStarted'

export const Route = createFileRoute('/get-started')({
  component: GetStartedPage,
})

function GetStartedPage() {
  return <GetStarted />
}
