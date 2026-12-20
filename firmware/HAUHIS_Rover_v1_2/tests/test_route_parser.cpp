// Host unit tests for HAUHIS Standalone Rover v1.0 route_parser.h
// Compile & run on host: g++ -std=c++17 -Wall -Wextra -Werror -I.. test_route_parser.cpp -o test_route_parser && ./test_route_parser

#include <stdio.h>
#include <assert.h>
#include "../route_parser.h"

static void test_inverted_l_newlines() {
  ParsedRoute r = RouteParser::parse("F3\nR\nF2\nSTOP");
  assert(r.ok);
  assert(r.count == 4);
  assert(r.hasStop);
  assert(r.totalCm == 50);
  assert(r.steps[0].op == OP_FORWARD && r.steps[0].cells == 3);
  assert(r.steps[1].op == OP_RIGHT);
  assert(r.steps[2].op == OP_FORWARD && r.steps[2].cells == 2);
  assert(r.steps[3].op == OP_STOP);
}

static void test_delimiters_and_comments() {
  ParsedRoute r = RouteParser::parse("# Demo route\nf1, l; F5  u180\nstop\n");
  assert(r.ok);
  assert(r.count == 5);
  assert(r.totalCm == 60);
  assert(r.steps[0].op == OP_FORWARD && r.steps[0].cells == 1);
  assert(r.steps[1].op == OP_LEFT);
  assert(r.steps[2].op == OP_FORWARD && r.steps[2].cells == 5);
  assert(r.steps[3].op == OP_UTURN);
  assert(r.steps[4].op == OP_STOP);
}

static void test_max_steps_and_boundaries() {
  ParsedRoute r = RouteParser::parse("F99\nSTOP");
  assert(r.ok && r.totalCm == 990);

  ParsedRoute r2 = RouteParser::parse("F100\nSTOP");
  assert(!r2.ok);

  ParsedRoute r3 = RouteParser::parse("F0\nSTOP");
  assert(!r3.ok);
}

static void test_invalid_inputs() {
  assert(!RouteParser::parse(nullptr).ok);
  assert(!RouteParser::parse("").ok);
  assert(!RouteParser::parse("   # comment only\n").ok);
  assert(!RouteParser::parse("F3\nR\nF2").ok);             // Missing STOP
  assert(!RouteParser::parse("F3\nSTOP\nF1").ok);           // Token after STOP
  assert(!RouteParser::parse("F-1\nSTOP").ok);             // Negative distance
  assert(!RouteParser::parse("Fabc\nSTOP").ok);            // Non-numeric
  assert(!RouteParser::parse("LEFT\nSTOP").ok);            // Unknown opcode
  assert(!RouteParser::parse("ABCDEFGHIJKLMNOP\nSTOP").ok);// Token too long
}

static void test_too_many_steps() {
  // 33 steps -> should fail (MAX_ROUTE_STEPS == 32)
  const char* big =
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 F1 STOP";
  ParsedRoute r = RouteParser::parse(big);
  assert(!r.ok);
}

static void test_exact_max_steps() {
  // 31 F1 + 1 STOP = 32 steps -> should pass
  const char* exact =
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 F1 "
    "F1 F1 F1 F1 F1 F1 F1 STOP";
  ParsedRoute r = RouteParser::parse(exact);
  assert(r.ok && r.count == 32 && r.totalCm == 310);
}

int main() {
  test_inverted_l_newlines();
  test_delimiters_and_comments();
  test_max_steps_and_boundaries();
  test_invalid_inputs();
  test_too_many_steps();
  test_exact_max_steps();
  printf("ALL 6 ROUTE PARSER TEST GROUPS PASSED\n");
  return 0;
}
