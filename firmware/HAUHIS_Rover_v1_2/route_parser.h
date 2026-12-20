#pragma once
// HAUHIS Standalone Rover v1.0 — Pure C++ Route Parser (Host-testable)
// Accepts compact newline, comma, semicolon, or whitespace-delimited tokens:
//   F1, F2, F3, F5 ... F99  (10 cm per block)
//   L                       (Turn left 90°)
//   R                       (Turn right 90°)
//   U                       (U-turn 180°, matches grid-routes.js U_TURN)
//   STOP                    (Finish and latch DONE)
// Comments start with '#' and run to end of line.

#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <ctype.h>
#include <string.h>
#include "types.h"

#ifndef MAX_ROUTE_STEPS
#define MAX_ROUTE_STEPS 32
#endif

struct ParsedRoute {
  bool      ok;
  RouteStep steps[MAX_ROUTE_STEPS];
  uint8_t   count;
  bool      hasStop;
  uint16_t  totalCm;
  char      error[64];
};

namespace RouteParser {

inline void setError(ParsedRoute& out, const char* msg) {
  out.ok = false;
  strncpy(out.error, msg, sizeof(out.error) - 1);
  out.error[sizeof(out.error) - 1] = '\0';
}

inline bool strEqIgnoreCase(const char* a, const char* b) {
  while (*a && *b) {
    if (toupper((unsigned char)*a) != toupper((unsigned char)*b)) return false;
    ++a;
    ++b;
  }
  return *a == '\0' && *b == '\0';
}

inline ParsedRoute parse(const char* text) {
  ParsedRoute out{};
  out.ok = false;
  out.count = 0;
  out.hasStop = false;
  out.totalCm = 0;
  out.error[0] = '\0';

  if (!text) {
    setError(out, "Null route text");
    return out;
  }

  const char* p = text;
  while (*p) {
    // Skip delimiters and whitespace
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ';' || *p == ',') {
      ++p;
    }
    if (*p == '#') {
      while (*p && *p != '\n') ++p;
      continue;
    }
    if (!*p) break;

    // Read single token
    char tok[16];
    size_t len = 0;
    while (*p && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n' && *p != ';' && *p != ',') {
      if (len + 1 >= sizeof(tok)) {
        setError(out, "Token too long");
        return out;
      }
      tok[len++] = *p++;
    }
    tok[len] = '\0';

    if (out.hasStop) {
      setError(out, "Unexpected token after STOP");
      return out;
    }
    if (out.count >= MAX_ROUTE_STEPS) {
      setError(out, "Too many route steps");
      return out;
    }

    RouteStep step{};
    if (strEqIgnoreCase(tok, "STOP")) {
      step.op = OP_STOP;
      step.cells = 0;
      out.hasStop = true;
    } else if (strEqIgnoreCase(tok, "L")) {
      step.op = OP_LEFT;
      step.cells = 0;
    } else if (strEqIgnoreCase(tok, "R")) {
      step.op = OP_RIGHT;
      step.cells = 0;
    } else if (strEqIgnoreCase(tok, "U") || strEqIgnoreCase(tok, "U180")) {
      step.op = OP_UTURN;
      step.cells = 0;
    } else if (toupper((unsigned char)tok[0]) == 'F' && len >= 2) {
      // Parse positive integer 1..99
      uint32_t val = 0;
      for (size_t i = 1; i < len; ++i) {
        if (!isdigit((unsigned char)tok[i])) {
          setError(out, "Invalid F<N> distance");
          return out;
        }
        val = val * 10u + (uint32_t)(tok[i] - '0');
        if (val > 99u) {
          setError(out, "F<N> exceeds 99 blocks");
          return out;
        }
      }
      if (val == 0) {
        setError(out, "F0 not allowed");
        return out;
      }
      step.op = OP_FORWARD;
      step.cells = (uint8_t)val;
      out.totalCm += (uint16_t)(val * 10u);
    } else {
      setError(out, "Unknown route token");
      return out;
    }

    out.steps[out.count++] = step;
  }

  if (out.count == 0) {
    setError(out, "Empty route");
    return out;
  }
  if (!out.hasStop) {
    setError(out, "Route must end with STOP");
    return out;
  }
  out.ok = true;
  return out;
}

inline const char* opLabel(const RouteStep& s, char* buf, size_t bufLen) {
  switch (s.op) {
    case OP_FORWARD:
      snprintf(buf, bufLen, "F%u (%u cm)", (unsigned)s.cells, (unsigned)(s.cells * 10));
      return buf;
    case OP_LEFT:  return "L (Left 90 deg)";
    case OP_RIGHT: return "R (Right 90 deg)";
    case OP_UTURN: return "U (U-turn 180 deg)";
    case OP_STOP:  return "STOP";
    default:       return "?";
  }
}

} // namespace RouteParser
