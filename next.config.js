/** @type {import('next').NextConfig} */
const nextConfig = {
  // Build plain static files into out/. There is no server or backend.
  output: 'export',
  // Write each route as <route>/index.html, which any static host can serve.
  trailingSlash: true,
}

export default nextConfig
