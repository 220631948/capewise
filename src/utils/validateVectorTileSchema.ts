const REQUIRED_FIELDS = ['erfnumber', 'municipality', 'zoning'];

export interface SchemaValidationResult {
  isValid: boolean;
  missingFields: string[];
}

export function validateVectorTileSchema(features: any[]): SchemaValidationResult {
  if (!features || features.length === 0) {
    return { isValid: false, missingFields: ['erfNumber', 'municipality', 'zoning'] };
  }

  const missingFields = new Set<string>(REQUIRED_FIELDS);
  const sampleSize = Math.min(features.length, 5);

  for (let i = 0; i < sampleSize; i++) {
    const props = features[i].properties || {};
    
    // Some sources might use different casing
    const lowercaseProps = Object.keys(props).reduce((acc: any, key) => {
      acc[key.toLowerCase()] = props[key];
      return acc;
    }, {});

    for (const field of Array.from(missingFields)) {
      if (lowercaseProps[field] !== undefined || lowercaseProps[field.replace('_', '')] !== undefined || lowercaseProps[field.replace('number', '_number')] !== undefined) {
        missingFields.delete(field);
      }
    }
    
    if (missingFields.size === 0) break;
  }

  // Map back to original casing for display
  const displayNames: Record<string, string> = {
    'erfnumber': 'erfNumber',
    'municipality': 'municipality',
    'zoning': 'zoning'
  };

  return {
    isValid: missingFields.size === 0,
    missingFields: Array.from(missingFields).map(f => displayNames[f] || f)
  };
}
