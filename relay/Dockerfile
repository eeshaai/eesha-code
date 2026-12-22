# The Eesha Code relay, as one small image: the phone app and the .NET relay.
#
# Built from the repository's root folder, because the phone app uses the
# encryption code in src/shared/relay:
#
#   docker build -f relay/Dockerfile -t eesha-relay .
#   docker run -p 127.0.0.1:8080:8080 \
#     -e Relay__Secret="$(openssl rand -base64 32)" \
#     -e Relay__RegistrationKey="<a long random text>" \
#     eesha-relay
#
# Put it behind a proxy that gives it https (Caddy, nginx, a cloud load
# balancer): phones only allow the encryption on https pages.
# GET /healthz answers "ok", for the proxy's or the host's health check.

# 1. The phone app.
FROM node:22-alpine AS web
WORKDIR /src
COPY src/shared/relay/ src/shared/relay/
COPY relay/web/package.json relay/web/package-lock.json relay/web/
RUN cd relay/web && npm ci
COPY relay/web/ relay/web/
RUN cd relay/web && npm run build

# 2. The relay.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS relay
WORKDIR /src
COPY relay/src/Eesha.Relay/Eesha.Relay.csproj relay/src/Eesha.Relay/
RUN dotnet restore relay/src/Eesha.Relay/Eesha.Relay.csproj
COPY relay/src/Eesha.Relay/ relay/src/Eesha.Relay/
COPY --from=web /src/relay/src/Eesha.Relay/wwwroot/ relay/src/Eesha.Relay/wwwroot/
RUN dotnet publish relay/src/Eesha.Relay/Eesha.Relay.csproj -c Release -o /app --no-restore

# 3. What runs: the ASP.NET Core runtime only, as a user with no rights.
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=relay /app .
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "Eesha.Relay.dll"]
