# Homebrew cask for Rubber Duck.
# Lives in the gabri83/homebrew-tap repository as Casks/rubber-duck.rb, so people can run:
#   brew install --cask gabri83/tap/rubber-duck
# After each release, set version and sha256 to the values `npm run dist` prints.
cask "rubber-duck" do
  version "0.1.0"
  sha256 "REPLACE_WITH_SHA256_FROM_NPM_RUN_DIST"

  url "https://github.com/gabri83/rubber-duck/releases/download/v#{version}/Rubber-Duck-#{version}-arm64.dmg"
  name "Rubber Duck"
  desc "3D desktop rubber duck that helps you debug your code"
  homepage "https://github.com/gabri83/rubber-duck"

  depends_on arch: :arm64
  depends_on macos: ">= :monterey"

  app "Rubber Duck.app"

  zap trash: "~/Library/Application Support/rubber-duck"
end
