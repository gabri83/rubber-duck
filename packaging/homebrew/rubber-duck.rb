# Homebrew cask for Rubber Duck.
# Lives in the gabri83/homebrew-tap repository as Casks/rubber-duck.rb, so people can run:
#   brew install --cask gabri83/tap/rubber-duck
# After each release, set version and sha256 to the values `npm run dist` prints.
cask "rubber-duck" do
  version "0.1.1"
  sha256 "c4a68c0c0e920d635afa30671e37a879633426956d5bc4fa977f3393feefa906"

  url "https://github.com/gabri83/rubber-duck/releases/download/v#{version}/Rubber-Duck-#{version}-arm64.dmg"
  name "Rubber Duck"
  desc "3D desktop rubber duck that helps you debug your code"
  homepage "https://github.com/gabri83/rubber-duck"

  depends_on arch: :arm64
  depends_on macos: :ventura

  app "Rubber Duck.app"

  zap trash: "~/Library/Application Support/rubber-duck"
end
