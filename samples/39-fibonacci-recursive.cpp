// input: n = 5
// input: n = 1
// expected: 5
// expected: 1
class Solution {
public:
    int fib(int n) {
        if (n < 2) return n;
        return fib(n - 1) + fib(n - 2);
    }
};
