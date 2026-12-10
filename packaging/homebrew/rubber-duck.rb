# Homebrew cask for Rubber Duck.
# Lives in the gabri83/homebrew-tap repository as Casks/rubber-duck.rb, so people can run:
#   brew install --cask gabri83/tap/rubber-duck
# After each release, set version and sha256 to the values `npm run dist` prints.
cask "rubber-duck" do
  version "0.1.2"
  sha256 "5e6f9045df0870f9e1fcbe2d2a5f6571e4589cdaa7a194260efd1acc77b49b80"

  url "https://github.com/gabri83/rubber-duck/releases/download/v#{version}/Rubber-Duck-#{version}-arm64.dmg"
  name "Rubber Duck"
  desc "3D desktop rubber duck that helps you debug your code"
  homepage "https://github.com/gabri83/rubber-duck"

  depends_on arch: :arm64
  depends_on macos: :ventura

  app "Rubber Duck.app"

  zap trash: "~/Library/Application Support/rubber-duck"
end
