def before():
    pass


def greet(name):
    print "hello", name


class Old:
    def fail(self):
        raise ValueError, "bad"


def after():
    pass
