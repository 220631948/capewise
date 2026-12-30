// ============================================================
// FILE: infra/valhalla/azure-container-app.bicep
// PURPOSE:
//   Declarative Azure Bicep template for running the CapeWise Western Cape
//   Valhalla pedestrian routing engine privately on Azure Container Apps
//   with versioned Azure Files tile storage and VNet integration for
//   capewise-fd-dev-api.
//
// RESPONSIBILITIES:
//   - Provision a private VNet with dedicated subnets for Azure Container Apps
//     and App Service Regional VNet Integration
//   - Provision an internal-only Azure Container Apps Managed Environment
//     (vnetConfiguration.internal = true) with Private DNS resolution
//   - Mount versioned Western Cape prebuilt tiles read-only via Azure Files
//   - Deploy the private Valhalla container with /status readiness & liveness probes
//   - Output the internal routing URL for capewise-fd-dev-api VALHALLA_ROUTING_URL
// ============================================================

targetScope = 'resourceGroup'

@description('Azure region for Valhalla networking and Container Apps resources.')
param location string = resourceGroup().location

@description('Virtual Network name shared between Container Apps and App Service VNet integration.')
param vnetName string = 'capewise-routing-vnet'

@description('Address space for the private routing Virtual Network.')
param vnetAddressPrefix string = '10.20.0.0/16'

@description('Delegated subnet name for the Azure Container Apps infrastructure.')
param acaSubnetName string = 'aca-infra-subnet'

@description('CIDR prefix for the Azure Container Apps subnet (minimum /23).')
param acaSubnetPrefix string = '10.20.0.0/23'

@description('Delegated subnet name for App Service Regional VNet Integration.')
param appServiceSubnetName string = 'appservice-vnet-subnet'

@description('CIDR prefix for the App Service Regional VNet Integration subnet.')
param appServiceSubnetPrefix string = '10.20.2.0/26'

@description('Azure Container Apps Managed Environment name.')
param environmentName string = 'capewise-valhalla-env'

@description('Private Valhalla Container App name.')
param containerAppName string = 'capewise-valhalla-routing'

@description('Container image serving prebuilt Western Cape Valhalla tiles.')
param valhallaImage string = 'ghcr.io/gis-ops/docker-valhalla/valhalla:latest'

@description('Active Western Cape OSM extract identifier.')
param networkVersion string = 'OSM_WESTERN_CAPE_2026_Q4'

@description('Azure Storage account hosting the prebuilt Valhalla Azure Files share.')
param storageAccountName string = 'capewisefddev'

@description('Azure Files share name containing versioned Western Cape tiles.')
param tileFileShareName string = 'valhalla-tiles'

@description('Subdirectory within the Azure Files share mounted into /custom_files.')
param tileShareSubPath string = 'releases/${networkVersion}'

@secure()
@description('Azure Storage account key used to mount the read-only Azure Files share.')
param storageAccountKey string

@description('vCPU allocation for the Valhalla container.')
param cpu string = '2'

@description('Memory allocation for the Valhalla container.')
param memory string = '4Gi'

@description('Minimum replica count (keep >= 1 to avoid cold-start isochrone timeouts).')
param minReplicas int = 1

@description('Maximum replica count for pedestrian routing bursts.')
param maxReplicas int = 2

resource vnet 'Microsoft.Network/virtualNetworks@2023-11-01' = {
  name: vnetName
  location: location
  properties: {
    addressSpace: {
      addressPrefixes: [
        vnetAddressPrefix
      ]
    }
    subnets: [
      {
        name: acaSubnetName
        properties: {
          addressPrefix: acaSubnetPrefix
          delegations: [
            {
              name: 'Microsoft.App.environments'
              properties: {
                serviceName: 'Microsoft.App/environments'
              }
            }
          ]
        }
      }
      {
        name: appServiceSubnetName
        properties: {
          addressPrefix: appServiceSubnetPrefix
          delegations: [
            {
              name: 'Microsoft.Web.serverFarms'
              properties: {
                serviceName: 'Microsoft.Web/serverFarms'
              }
            }
          ]
        }
      }
    ]
  }
}

resource valhallaEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: environmentName
  location: location
  properties: {
    vnetConfiguration: {
      internal: true
      infrastructureSubnetId: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, acaSubnetName)
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}

resource privateDnsZone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: valhallaEnv.properties.defaultDomain
  location: 'global'
}

resource privateDnsARecord 'Microsoft.Network/privateDnsZones/A@2020-06-01' = {
  parent: privateDnsZone
  name: '*'
  properties: {
    ttl: 300
    aRecords: [
      {
        ipv4Address: valhallaEnv.properties.staticIp
      }
    ]
  }
}

resource privateDnsVnetLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: privateDnsZone
  name: '${vnetName}-link'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: vnet.id
    }
  }
}

resource tileStorage 'Microsoft.App/managedEnvironments/storages@2024-03-01' = {
  parent: valhallaEnv
  name: 'valhalla-tiles'
  properties: {
    azureFile: {
      accountName: storageAccountName
      accountKey: storageAccountKey
      shareName: tileFileShareName
      accessMode: 'ReadOnly'
    }
  }
}

resource valhallaApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: containerAppName
  location: location
  dependsOn: [
    tileStorage
    privateDnsARecord
    privateDnsVnetLink
  ]
  properties: {
    managedEnvironmentId: valhallaEnv.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        // Strictly private: never expose Valhalla on public internet interfaces.
        external: false
        targetPort: 8002
        transport: 'http'
        allowInsecure: true
      }
    }
    template: {
      containers: [
        {
          name: 'valhalla'
          image: valhallaImage
          resources: {
            cpu: json(cpu)
            memory: memory
          }
          env: [
            {
              name: 'WESTERN_CAPE_EXTRACT_VERSION'
              value: networkVersion
            }
            {
              name: 'tile_urls'
              value: ''
            }
            {
              name: 'serve_tiles'
              value: 'True'
            }
            {
              name: 'use_tiles_ignore_pbf'
              value: 'True'
            }
            {
              name: 'force_rebuild'
              value: 'False'
            }
            {
              name: 'build_admins'
              value: 'False'
            }
            {
              name: 'build_time_zones'
              value: 'False'
            }
            {
              name: 'build_elevation'
              value: 'False'
            }
            {
              name: 'build_transit'
              value: 'False'
            }
            {
              name: 'build_tar'
              value: 'False'
            }
            {
              name: 'server_threads'
              value: '4'
            }
          ]
          volumeMounts: [
            {
              volumeName: 'valhalla-tiles'
              mountPath: '/custom_files'
              subPath: tileShareSubPath
            }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: {
                path: '/status'
                port: 8002
                scheme: 'HTTP'
              }
              initialDelaySeconds: 10
              periodSeconds: 5
              timeoutSeconds: 3
              failureThreshold: 24
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/status'
                port: 8002
                scheme: 'HTTP'
              }
              periodSeconds: 10
              timeoutSeconds: 3
              failureThreshold: 3
            }
            {
              type: 'Liveness'
              httpGet: {
                path: '/status'
                port: 8002
                scheme: 'HTTP'
              }
              periodSeconds: 15
              timeoutSeconds: 3
              failureThreshold: 3
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
      }
      volumes: [
        {
          name: 'valhalla-tiles'
          storageName: 'valhalla-tiles'
          storageType: 'AzureFile'
        }
      ]
    }
  }
}

output valhallaInternalUrl string = 'https://${valhallaApp.properties.configuration.ingress.fqdn}'
output containerAppFqdn string = valhallaApp.properties.configuration.ingress.fqdn
output appServiceSubnetId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, appServiceSubnetName)
output networkVersion string = networkVersion
